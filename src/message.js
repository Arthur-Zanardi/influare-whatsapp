const { serviceError } = require('./errors');

// WA Web renamed this getter in some builds; both values are native identifiers.
// Do not rebuild IDs from text/timestamps or use the non-unique short message key.
function serializedId(value) {
    const candidates = typeof value === 'string' ? [value] : [value?._serialized, value?.$1];
    return candidates.find(candidate => typeof candidate === 'string' && candidate.trim()) || null;
}

function normalizeMessage(msg, ownId) {
    const raw = msg.rawData || {};
    const from = serializedId(msg.from) || serializedId(raw.from);
    if (msg.isStatus || from === 'status@broadcast' || msg.type !== 'chat') return null;
    if (typeof msg.body !== 'string') throw serviceError('MESSAGE_PROCESSING_FAILED');
    if (!msg.body.trim()) return null;

    const id = serializedId(msg.id) || serializedId(raw.id);
    if (!id) throw serviceError('MESSAGE_ID_MISSING');
    const fromMe = typeof msg.fromMe === 'boolean' ? msg.fromMe : (msg.id?.fromMe ?? raw.id?.fromMe);
    const to = serializedId(msg.to) || serializedId(raw.to);
    const author = serializedId(msg.author) || serializedId(raw.author);
    const chatId = fromMe ? to : from;
    const senderId = fromMe ? serializedId(ownId) || from : author || from;
    if (typeof fromMe !== 'boolean' || !chatId || !senderId || (fromMe && !to) || (!fromMe && chatId.endsWith('@g.us') && !author)) {
        throw serviceError('MESSAGE_CONTEXT_INVALID');
    }
    return { id, direction: fromMe ? 'outbound' : 'inbound', chatId, senderId,
        recipientId: to, text: msg.body, timestamp: msg.timestamp,
    };
}

module.exports = { serializedId, normalizeMessage };
