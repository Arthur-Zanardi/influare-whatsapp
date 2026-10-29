const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { randomUUID } = require('node:crypto');
const { createTransport } = require('../src/transport');
const { SessionManager } = require('../src/session-manager');
const { safeErrorDetails, serviceError } = require('../src/errors');
const { Message } = require('whatsapp-web.js');

const privateText = 'synthetic-private-message';
const config = { appUrl: 'http://example.invalid', webhookSecret: 'synthetic-private-webhook-key' };

test('native ID aliases from the installed Message class reach the webhook with direction and group context', async () => {
    const delivered = [], logs = [];
    const client = Object.assign(new EventEmitter(), {
        info: { wid: { $1: 'self@c.us' } }, initialize: async () => {}, destroy: async () => {},
        getContactById: async () => ({ name: 'synthetic-private-name' }),
    });
    const manager = new SessionManager({
        registry: { save: async () => {}, load: async () => [] }, createClient: () => client,
        validate: async () => true, deliver: async payload => { delivered.push(payload); },
        toDataURL: async () => '', logger: entry => logs.push(JSON.parse(entry)),
    });
    try {
        await manager.connect({ ownerId: randomUUID(), integrationId: randomUUID(), connectionId: randomUUID() });
        for (const fromMe of [false, true]) {
            const nativeId = `${fromMe}_synthetic-group@g.us_NATIVE_${fromMe}`;
            const raw = { id: { fromMe, remote: 'synthetic-group@g.us', id: `NATIVE_${fromMe}`, $1: nativeId },
                type: 'chat', body: privateText, t: 1792922400,
                from: { $1: fromMe ? 'self@c.us' : 'synthetic-group@g.us' },
                to: { $1: fromMe ? 'synthetic-group@g.us' : 'self@c.us' }, author: { $1: 'synthetic-member@lid' },
            };
            client.emit('message_create', new Message(client, raw));
        }
        await new Promise(resolve => setImmediate(resolve));
        assert.equal(delivered.length, 2);
        assert.deepEqual(delivered.map(value => value.direction), ['inbound', 'outbound']);
        assert.equal(delivered[0].id, 'false_synthetic-group@g.us_NATIVE_false');
        assert.equal(delivered[0].senderId, 'synthetic-member@lid');
        assert.equal(delivered[1].senderId, 'self@c.us');
        assert.ok(delivered.every(value => value.chatId === 'synthetic-group@g.us'));
        assert.equal(logs.filter(value => value.event === 'message.delivery_failed').length, 0);
    } finally { await manager.close(); }
});

test('contact lookup failure does not block a native-ID message or lose its sender', async () => {
    const delivered = [];
    const client = Object.assign(new EventEmitter(), { initialize: async () => {}, destroy: async () => {},
        getContactById: async () => { throw new Error('synthetic-contact-unavailable'); },
    });
    const manager = new SessionManager({ registry: { save: async () => {}, load: async () => [] },
        createClient: () => client, validate: async () => true, deliver: async payload => delivered.push(payload),
        toDataURL: async () => '', logger: () => {},
    });
    try {
        const binding = { ownerId: randomUUID(), integrationId: randomUUID(), connectionId: randomUUID() };
        await manager.connect(binding);
        client.emit('message_create', new Message(client, { id: { $1: 'false_synthetic-peer@lid_NATIVE', fromMe: false, id: 'NATIVE' },
            from: { $1: 'synthetic-peer@lid' }, to: { $1: 'synthetic-self@c.us' }, body: privateText, type: 'chat', t: 1792922400,
        }));
        await new Promise(resolve => setImmediate(resolve));
        assert.equal(delivered.length, 1);
        assert.equal(delivered[0].from, 'synthetic-peer@lid');
        assert.equal(delivered[0].senderId, 'synthetic-peer@lid');
        assert.equal(delivered[0].ownerId, binding.ownerId);
    } finally { await manager.close(); }
});

test('delivery errors preserve HTTP status without reading or logging the response body', async () => {
    for (const status of [400, 401, 403, 404, 500, 503]) {
        let readBody = false;
        const transport = createTransport(config, async () => ({ ok: false, status, json: () => { readBody = true; throw new Error(privateText); } }));
        await assert.rejects(transport.deliver({ text: privateText }), error => {
            assert.equal(error.code, 'WEBHOOK_HTTP_ERROR');
            assert.equal(error.httpStatus, status);
            const details = safeErrorDetails(error);
            assert.equal(details.httpStatus, status);
            assert.ok(!JSON.stringify(details).includes(privateText));
            assert.ok(!JSON.stringify(details).includes(config.webhookSecret));
            return true;
        });
        assert.equal(readBody, false);
    }
});

test('network failure and timeout have distinct safe delivery diagnostics', async () => {
    const network = Object.assign(new TypeError(privateText), { cause: Object.assign(new Error(config.webhookSecret), { code: 'ECONNREFUSED' }) });
    for (const [error, expected] of [
        [network, { code: 'WEBHOOK_NETWORK_ERROR', networkCode: 'ECONNREFUSED' }],
        [new DOMException(privateText, 'TimeoutError'), { code: 'WEBHOOK_TIMEOUT' }],
        [new DOMException(privateText, 'AbortError'), { code: 'WEBHOOK_TIMEOUT' }],
    ]) {
        const transport = createTransport(config, async () => { throw error; });
        await assert.rejects(transport.deliver({ text: privateText }), failure => {
            const details = safeErrorDetails(failure);
            assert.equal(details.code, expected.code);
            assert.equal(details.networkCode, expected.networkCode);
            assert.ok(!JSON.stringify(details).includes(privateText));
            assert.ok(!JSON.stringify(details).includes(config.webhookSecret));
            return true;
        });
    }
    assert.equal(safeErrorDetails(Object.assign(serviceError('WEBHOOK_NETWORK_ERROR'), { networkCode: privateText })).networkCode, undefined);
    assert.equal(safeErrorDetails(Object.assign(serviceError('WEBHOOK_HTTP_ERROR'), { httpStatus: privateText })).httpStatus, undefined);
});

test('shutdown aborts pending validation and delivery without new requests', async () => {
    let calls = 0;
    const transport = createTransport(config, async (_url, options) => {
        calls++;
        return new Promise((_resolve, reject) => options.signal.addEventListener('abort', () => reject(options.signal.reason), { once: true }));
    });
    const validation = assert.rejects(transport.validate({}), { code: 'SERVICE_STOPPING' });
    const delivery = assert.rejects(transport.deliver({ text: privateText }), { code: 'SERVICE_STOPPING' });
    transport.close();
    await Promise.all([validation, delivery]);
    await assert.rejects(transport.deliver({ text: privateText }), { code: 'SERVICE_STOPPING' });
    assert.equal(calls, 2);
});

test('restore validation distinguishes HTTP rejection and invalid responses', async () => {
    await assert.rejects(createTransport(config, async () => new Response(null, { status: 503 })).validate({}), { code: 'VALIDATION_HTTP_ERROR', httpStatus: 503 });
    await assert.rejects(createTransport(config, async () => Response.json({})).validate({}), { code: 'VALIDATION_RESPONSE_INVALID' });
    await assert.rejects(createTransport(config, async () => new Response('not-json')).validate({}), { code: 'VALIDATION_RESPONSE_INVALID' });
});

test('message failures distinguish preparation and HTTP rejection while containing private data', async () => {
    const logs = [];
    const client = Object.assign(new EventEmitter(), { initialize: async () => {}, destroy: async () => {} });
    const transport = createTransport(config, async () => new Response(privateText, { status: 400 }));
    const manager = new SessionManager({
        registry: { save: async () => {}, load: async () => [] }, createClient: () => client,
        validate: async () => true, deliver: transport.deliver, toDataURL: async () => '', logger: entry => logs.push(JSON.parse(entry)),
    });
    const binding = { ownerId: randomUUID(), integrationId: randomUUID(), connectionId: randomUUID() };
    try {
        await manager.connect(binding);
        const message = { id: { _serialized: 'synthetic-native-id' }, type: 'chat', body: privateText, from: 'synthetic-sender@lid',
            to: 'synthetic-self@c.us', fromMe: false, timestamp: 1792922400, getContact: async () => ({ name: 'synthetic-private-name' }) };
        client.emit('message_create', { ...message, id: undefined });
        client.emit('message_create', { ...message, from: undefined });
        client.emit('message_create', message);
        client.emit('message_create', { ...message, body: { privateText } });
        await new Promise(resolve => setImmediate(resolve));
        assert.deepEqual(new Set(logs.map(entry => entry.code)), new Set(['MESSAGE_ID_MISSING', 'MESSAGE_CONTEXT_INVALID', 'WEBHOOK_HTTP_ERROR', 'MESSAGE_PROCESSING_FAILED']));
        assert.equal(logs.find(entry => entry.code === 'WEBHOOK_HTTP_ERROR').httpStatus, 400);
        assert.ok(logs.every(entry => entry.event === 'message.delivery_failed' && entry.integrationId === binding.integrationId));
        for (const secret of [privateText, config.webhookSecret, 'synthetic-private-name', 'synthetic-sender@lid']) assert.ok(!JSON.stringify(logs).includes(secret));
        assert.equal((await manager.status(binding)).status, 'initializing');
    } finally { await manager.close(); }
});
