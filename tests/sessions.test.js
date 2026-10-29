const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { randomUUID } = require('node:crypto');
const { SessionManager } = require('../src/session-manager');
const { clientOptions } = require('../src/whatsapp-client');
const { createTransport } = require('../src/transport');
const { loadConfig } = require('../src/config');

const binding = () => ({ ownerId: randomUUID(), integrationId: randomUUID(), connectionId: randomUUID() });
const tick = () => new Promise(resolve => setImmediate(resolve));
class FakeClient extends EventEmitter {
    constructor() { super(); this.info = { wid: { _serialized: 'self@c.us' } }; this.destroyed = 0; this.loggedOut = 0; }
    async initialize() {}
    async destroy() { this.destroyed++; }
    async logout() { this.loggedOut++; }
}
function fixture(overrides = {}) {
    const clients = [], delivered = [], timers = [], logs = [];
    let saved = [];
    const registry = { load: async () => saved, save: async entries => { saved = JSON.parse(JSON.stringify(entries)); } };
    const manager = new SessionManager({ registry,
        createClient: () => { const client = new FakeClient(); clients.push(client); return client; },
        validate: async () => true, toDataURL: async qr => `data:image/png;base64,${qr}`,
        deliver: async data => delivered.push(data), logger: text => logs.push(text),
        setTimer: (callback, delay) => { const timer = { callback, delay }; timers.push(timer); return timer; },
        clearTimer: timer => { timer.cancelled = true; }, ...overrides,
    });
    return { manager, clients, delivered, timers, logs, registry };
}
const message = (extra = {}) => ({ id: { _serialized: 'message-native-1' }, from: 'group@g.us', to: 'self@c.us', author: 'participant@lid',
    type: 'chat', body: 'Mensagem fictícia', timestamp: 1792922400, fromMe: false,
    getContact: async () => ({ name: 'Nome fictício' }), ...extra });

test('concurrent connects create only one client; QR and profiles are isolated', async () => {
    const f = fixture(), a = binding(), b = binding();
    await Promise.all([f.manager.connect(a), f.manager.connect(a), f.manager.connect(b)]);
    assert.equal(f.clients.length, 2);
    f.clients[0].emit('qr', 'QQ=='); f.clients[1].emit('qr', 'Qg=='); await tick();
    assert.notEqual((await f.manager.status(a)).qr, (await f.manager.status(b)).qr);
    f.clients[0].emit('ready');
    assert.equal((await f.manager.status(a)).status, 'connected');
    assert.equal((await f.manager.status(a)).qr, null);
    assert.equal((await f.manager.status(b)).status, 'qr_ready');
    const config = { dataDir: '/tmp/synthetic-whatsapp', disableSandbox: false };
    assert.notEqual(clientOptions(config, a).authStrategy.dataPath, clientOptions(config, b).authStrategy.dataPath);
    assert.equal(clientOptions(config, a).authStrategy.clientId, a.integrationId);
    assert.notEqual(clientOptions(config, a).authStrategy.dataPath, clientOptions(config, { ...a, connectionId: randomUUID() }).authStrategy.dataPath);
    await f.manager.close();
});

test('ownership cannot change and mismatched bindings cannot read or disconnect', async () => {
    const f = fixture(), a = binding(), intruder = { ...a, ownerId: randomUUID() };
    await f.manager.connect(a);
    await assert.rejects(f.manager.connect(intruder), { status: 403 });
    await assert.rejects(f.manager.status(intruder), { status: 403 });
    await assert.rejects(f.manager.disconnect(intruder), { status: 403 });
    await assert.rejects(f.manager.disconnect({ ...a, connectionId: randomUUID() }), { status: 403 });
    assert.equal(f.clients[0].loggedOut, 0);
    await f.manager.close();
});

test('received, sent and group messages retain identities; non-text/status are ignored', async () => {
    const f = fixture(), a = binding(), b = binding();
    await f.manager.connect(a); await f.manager.connect(b);
    const client = f.clients[0];
    client.emit('message_create', message());
    client.emit('message_create', message({ fromMe: true, from: 'self@c.us', to: 'group@g.us' }));
    client.emit('message_create', message({ isStatus: true }));
    client.emit('message_create', message({ type: 'image' }));
    await tick();
    assert.equal(f.delivered.length, 2);
    assert.equal(f.delivered[0].ownerId, a.ownerId);
    assert.equal(f.delivered[0].senderId, 'participant@lid');
    assert.equal(f.delivered[0].chatId, 'group@g.us');
    assert.equal(f.delivered[1].direction, 'outbound');
    assert.equal(f.delivered[1].senderId, 'self@c.us');
    assert.equal(f.delivered[1].recipientId, 'group@g.us');
    assert.ok(f.logs.every(log => !log.includes('Mensagem fictícia') && !log.includes('Nome fictício')));
    await f.manager.disconnect(a);
    client.emit('message_create', message()); await tick();
    assert.equal(f.delivered.length, 2);
    assert.equal(f.clients[1].loggedOut, 0);
    await f.manager.close();
});

test('late contact lookups and QR conversions cannot publish after revocation', async () => {
    let resolveQR, resolveContact;
    const f = fixture({ toDataURL: () => new Promise(resolve => { resolveQR = resolve; }) }), a = binding();
    await f.manager.connect(a);
    f.clients[0].emit('qr', 'old');
    f.clients[0].emit('message_create', message({ getContact: () => new Promise(resolve => { resolveContact = resolve; }) }));
    await tick(); await f.manager.disconnect(a);
    resolveQR('data:image/png;base64,QQ=='); resolveContact({ name: 'Late contact' }); await tick();
    assert.deepEqual(await f.manager.status(a), { status: 'disconnected', qr: null });
    assert.equal(f.delivered.length, 0);
    await f.manager.close();
});

test('restart revalidates each binding and suspends revoked or unreachable sessions', async () => {
    const a = binding(), b = binding(), c = binding();
    const f = fixture({ validate: async x => { if (x.integrationId === c.integrationId) throw new Error('offline'); return x.integrationId === a.integrationId; } });
    await f.registry.save([a,b,c].map(x => ({ ...x, enabled: true })));
    await f.manager.restore();
    assert.equal(f.clients.length, 1);
    assert.equal((await f.manager.status(a)).status, 'initializing');
    assert.equal((await f.manager.status(b)).status, 'error');
    assert.equal((await f.manager.status(c)).status, 'error');
    await f.manager.close();
});

test('transient failures retry at 2, 5, 15 seconds and then stop', async () => {
    const f = fixture({ createClient: () => { throw new Error('synthetic launch failure'); } }), a = binding();
    await f.manager.connect(a);
    for (let i = 0; i < 3; i++) { f.timers[i].callback(); await tick(); }
    assert.deepEqual(f.timers.map(x => x.delay), [2000, 5000, 15000]);
    assert.equal((await f.manager.status(a)).status, 'error');
    await f.manager.close();
});

test('authentication failure, QR failure and delivery failure are contained per session', async () => {
    const f = fixture({ toDataURL: async () => { throw new Error('QR failed'); }, deliver: async () => { throw new Error('offline'); } }), a = binding(), b = binding();
    await f.manager.connect(a); await f.manager.connect(b);
    f.clients[0].emit('qr', 'invalid'); await tick();
    assert.equal((await f.manager.status(a)).status, 'error');
    f.clients[1].emit('ready'); f.clients[1].emit('message_create', message()); await tick();
    assert.equal((await f.manager.status(b)).status, 'connected');
    f.clients[1].emit('auth_failure'); await tick();
    assert.equal((await f.manager.status(b)).status, 'error');
    await f.manager.close();
});

test('shutdown during initialize closes a late browser without creating another client', async () => {
    let finish;
    const f = fixture({ createClient: () => { const client = new FakeClient(); client.initialize = () => new Promise(resolve => { finish = resolve; }); f.clients.push(client); return client; } }), a = binding();
    await f.manager.connect(a); await tick();
    const closing = f.manager.close();
    await tick(); finish(); await closing;
    assert.ok(f.clients[0].destroyed >= 1);
    await assert.rejects(f.manager.connect(a), { status: 503 });
});

test('shutdown during validation cannot create a client after the manager closes', async () => {
    let finish;
    const f = fixture({ validate: () => new Promise(resolve => { finish = resolve; }) });
    const connecting = f.manager.connect(binding());
    await tick();
    await f.manager.close();
    const rejected = assert.rejects(connecting, { status: 503 });
    finish(true);
    await rejected;
    assert.equal(f.clients.length, 0);
});

test('shutdown during profile replacement cannot leave a new client running', async () => {
    const f = fixture(), a = binding();
    await f.manager.connect(a); await tick();
    let finish;
    const cleanup = new Promise(resolve => { finish = resolve; });
    f.clients[0].destroy = async () => { if (++f.clients[0].destroyed === 1) await cleanup; };
    const replacing = f.manager.connect({ ...a, connectionId: randomUUID() });
    await tick();
    const rejected = assert.rejects(replacing, { status: 503 });
    const closing = f.manager.close();
    finish();
    await rejected; await closing;
    assert.equal(f.clients.length, 1);
});

test('shutdown during retry validation does not initialize another client', async () => {
    let finish, validations = 0;
    const f = fixture({ validate: async () => {
        if (++validations === 1) return true;
        return new Promise(resolve => { finish = resolve; });
    } }), a = binding();
    await f.manager.connect(a); await tick();
    f.clients[0].emit('disconnected', 'NAVIGATION');
    f.timers[0].callback(); await tick();
    const closing = f.manager.close();
    finish(true); await closing;
    assert.equal(f.clients.length, 1);
});

test('registry failure during logout still stops only the revoked client', async () => {
    const f = fixture(), a = binding(), b = binding();
    await f.manager.connect(a); await f.manager.connect(b); await tick();
    f.clients.forEach(client => client.emit('ready'));
    f.registry.save = async () => { throw new Error('synthetic disk failure'); };
    await assert.rejects(f.manager.disconnect(a), /synthetic disk failure/);
    assert.equal(f.clients[0].loggedOut, 1);
    assert.ok(f.clients[0].destroyed > 0);
    assert.equal(f.clients[1].destroyed, 0);
    assert.deepEqual(await f.manager.status(a), { status: 'disconnected', qr: null });
    assert.equal((await f.manager.status(b)).status, 'connected');
    await f.manager.close();
});

test('transport uses private key, validates restoration and rejects failed delivery', async () => {
    const calls = [], config = { appUrl: 'http://example.invalid', webhookSecret: 'synthetic-webhook-secret' };
    const transport = createTransport(config, async (url, options) => { calls.push({ url, options }); return Response.json({ enabled: true }); });
    assert.equal(await transport.validate(binding()), true);
    await transport.deliver({ synthetic: true });
    assert.equal(calls[0].options.headers['x-api-key'], config.webhookSecret);
    assert.ok(calls[0].options.signal);
    assert.equal(await createTransport(config, async () => new Response(null, { status: 403 })).validate(binding()), false);
    await assert.rejects(createTransport(config, async () => new Response(null, { status: 500 })).deliver({}));
    assert.throws(() => loadConfig({}));
    assert.throws(() => loadConfig({ WHATSAPP_SERVICE_API_KEY: 'x'.repeat(32), WHATSAPP_WEBHOOK_SECRET: 'x'.repeat(32) }));
});
