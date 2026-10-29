const path = require('node:path');
const { serviceError } = require('./errors');

function loadConfig(env = process.env) {
    const apiKey = env.WHATSAPP_SERVICE_API_KEY;
    const webhookSecret = env.WHATSAPP_WEBHOOK_SECRET;
    if (!apiKey || apiKey.length < 32 || !webhookSecret || webhookSecret.length < 32 || apiKey === webhookSecret) {
        throw serviceError('CONFIG_SECRETS');
    }
    let appUrl;
    try { appUrl = new URL(env.INFLUARE_URL || 'http://127.0.0.1:3000'); }
    catch { throw serviceError('CONFIG_URL'); }
    if (!['http:', 'https:'].includes(appUrl.protocol) || appUrl.username || appUrl.password) throw serviceError('CONFIG_URL');
    const port = Number(env.PORT || 3001);
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw serviceError('CONFIG_PORT');
    return { apiKey, webhookSecret, appUrl: appUrl.origin,
        host: env.HOST || '127.0.0.1', port,
        dataDir: path.resolve(env.WHATSAPP_DATA_DIR || '.data/whatsapp'),
        disableSandbox: env.WHATSAPP_DISABLE_SANDBOX === 'true',
    };
}
module.exports = { loadConfig };
