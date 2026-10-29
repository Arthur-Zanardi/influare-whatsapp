const { test } = require('node:test');
const assert = require('node:assert/strict');
const { Message } = require('whatsapp-web.js');
const { serializedId, normalizeMessage } = require('../src/message');

function fixture(field, fromMe = false, group = false) {
    const peer = group ? 'synthetic-group@g.us' : 'synthetic-peer@lid';
    const nativeId = `${fromMe}_${peer}_NATIVE_KEY`;
    const raw = { id: { [field]: nativeId, id: 'NATIVE_KEY', remote: peer, fromMe },
        from: { [field]: fromMe ? 'synthetic-self@c.us' : peer },
        to: { [field]: fromMe ? peer : 'synthetic-self@c.us' },
        author: group && !fromMe ? { [field]: 'synthetic-member@lid' } : undefined,
        type: 'chat', body: 'Texto inteiramente sintético', t: 1792922400,
    };
    return { message: new Message({}, raw), raw, peer, nativeId };
}

test('installed Message shapes keep native IDs, directions and participants in both getter formats', () => {
    for (const field of ['_serialized', '$1']) for (const fromMe of [false, true]) for (const group of [false, true]) {
        const { message, raw, peer, nativeId } = fixture(field, fromMe, group);
        const before = JSON.stringify(raw);
        const result = normalizeMessage(message, { [field]: 'synthetic-self@c.us' });
        assert.equal(result.id, nativeId);
        assert.equal(result.direction, fromMe ? 'outbound' : 'inbound');
        assert.equal(result.chatId, peer);
        assert.equal(result.senderId, fromMe ? 'synthetic-self@c.us' : group ? 'synthetic-member@lid' : peer);
        assert.equal(result.recipientId, fromMe ? peer : 'synthetic-self@c.us');
        assert.equal(result.text, raw.body);
        assert.equal(JSON.stringify(raw), before);
    }
});

test('changing the exposed getter preserves the same complete native ID', () => {
    assert.equal(normalizeMessage(fixture('_serialized').message).id, normalizeMessage(fixture('$1').message).id);
    assert.equal(serializedId({ _serialized: 'native-old', $1: 'native-new' }), 'native-old');
    assert.equal(serializedId({ _serialized: '', $1: 'native-new' }), 'native-new');
    assert.equal(serializedId({ id: 'short-part-only' }), null);
    for (const invalid of [undefined, null, {}, { $1: 42 }, { $1: '   ' }]) assert.equal(serializedId(invalid), null);
});

test('missing native ID is rejected rather than reconstructed from content or a short key', () => {
    const { raw } = fixture('$1');
    delete raw.id.$1;
    assert.throws(() => normalizeMessage(new Message({}, raw)), { code: 'MESSAGE_ID_MISSING' });
});

test('missing direction, recipient or group participant is rejected rather than misattributed', () => {
    for (const scenario of ['direction', 'recipient', 'participant']) {
        const { raw } = fixture('$1', scenario === 'recipient', true);
        if (scenario === 'direction') delete raw.id.fromMe;
        if (scenario === 'recipient') delete raw.to;
        if (scenario === 'participant') delete raw.author;
        assert.throws(() => normalizeMessage(new Message({}, raw)), { code: 'MESSAGE_CONTEXT_INVALID' });
    }
});

test('status, media and blank bodies remain ignored with renamed ID getters', () => {
    const { raw } = fixture('$1');
    assert.equal(normalizeMessage(new Message({}, { ...raw, from: { $1: 'status@broadcast' } })), null);
    assert.equal(normalizeMessage(new Message({}, { ...raw, type: 'image' })), null);
    assert.equal(normalizeMessage(new Message({}, { ...raw, body: '  ' })), null);
});
