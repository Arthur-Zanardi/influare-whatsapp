const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { IncomingMessage, ServerResponse } = require('node:http');
const { Socket } = require('node:net');
const { Registry } = require('../src/registry');
const { createApp } = require('../src/app');
const { SessionManager } = require('../src/session-manager');
const binding = () => ({ ownerId: randomUUID(), integrationId: randomUUID(), connectionId: randomUUID() });

// Express is exercised without listening on any socket or starting a service.
function request(app, method, url, body, key) {
    return new Promise((resolve, reject) => {
        const req = new IncomingMessage(new Socket());
        req.method = method; req.url = url;
        const content = body ? JSON.stringify(body) : '';
        req.headers = { ...(key ? { authorization: `Bearer ${key}` } : {}), ...(body ? { 'content-type': 'application/json', 'content-length': String(Buffer.byteLength(content)) } : {}) };
        const res = new ServerResponse(req);
        res.end = chunk => { resolve({ status: res.statusCode, data: chunk ? JSON.parse(String(chunk)) : null, headers: res.getHeaders() }); return res; };
        app.handle(req, res, reject);
        if (content) req.push(content);
        req.push(null);
    });
}

test('registry snapshots survive restart, enforce permissions and lock the volume', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'influare-whatsapp-test-'));
    try {
        const registry = new Registry(dir); await registry.acquire();
        await assert.rejects(new Registry(dir).acquire(), { code: 'EEXIST' });
        const a = { ...binding(), enabled: true }, b = { ...binding(), enabled: false };
        await Promise.all([registry.save([a]), registry.save([a,b])]);
        assert.deepEqual(await new Registry(dir).load(), [a,b]);
        assert.equal((await fs.stat(path.join(dir, 'sessions.json'))).mode & 0o777, 0o600);
        await registry.release();
        const second = new Registry(dir); await second.acquire(); await second.release();
        await fs.writeFile(path.join(dir, 'sessions.json'), '{}');
        await assert.rejects(second.load(), { code: 'REGISTRY_INVALID' });
        await fs.writeFile(path.join(dir, 'sessions.json'), '{invalid-json');
        await assert.rejects(second.load(), { code: 'REGISTRY_INVALID' });
    } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('HTTP rejects unauthenticated calls, legacy QR and invalid bindings without opening a port', async () => {
    let calls = 0;
    const key = 'synthetic-control-key';
    const app = createApp({ apiKey: key, manager: { connect: async () => { calls++; return { status: 'initializing', qr: null }; } } });
    const a = binding(), url = `/api/sessions/${a.integrationId}`;
    assert.equal((await request(app, 'POST', url, a)).status, 401);
    assert.equal((await request(app, 'POST', url, a, 'wrong')).status, 401);
    assert.equal((await request(app, 'POST', '/api/sessions/bad', a, key)).status, 400);
    assert.equal((await request(app, 'POST', url, { ...a, integrationId: randomUUID() }, key)).status, 400);
    assert.equal((await request(app, 'GET', '/api/conectar-whatsapp')).status, 410);
    const result = await request(app, 'POST', url, a, key);
    assert.equal(result.status, 200);
    assert.equal(result.headers['cache-control'], 'no-store');
    assert.equal(result.headers['access-control-allow-origin'], undefined);
    assert.equal(calls, 1);
});

test('HTTP cannot read or disconnect another owner, even with a valid service key', async () => {
    const manager = new SessionManager({ registry: { load: async () => [], save: async () => {} }, validate: async () => true,
        createClient: () => ({ on() {}, initialize: async () => {}, destroy: async () => {}, logout: async () => {} }), toDataURL: async () => '', deliver: async () => {}, logger: () => {} });
    const key = 'synthetic-control-key', app = createApp({ manager, apiKey: key }), a = binding();
    await manager.connect(a);
    const bad = { ...a, ownerId: randomUUID() };
    const url = `/api/sessions/${a.integrationId}`;
    assert.equal((await request(app, 'GET', `${url}?ownerId=${bad.ownerId}&connectionId=${bad.connectionId}`, null, key)).status, 403);
    assert.equal((await request(app, 'DELETE', url, bad, key)).status, 403);
    await manager.close();
});
