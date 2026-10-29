const path = require('node:path');
const { Client, LocalAuth } = require('whatsapp-web.js');
function clientOptions(config, binding) {
    return {
        authStrategy: new LocalAuth({ clientId: binding.integrationId,
            // A replaced connection never opens the previous account's profile.
            dataPath: path.join(config.dataDir, 'profiles', binding.connectionId),
        }),
        webVersionCache: { type: 'local', path: path.join(config.dataDir, 'cache') },
        puppeteer: { headless: true, args: config.disableSandbox ? ['--no-sandbox', '--disable-setuid-sandbox'] : [] },
    };
}
function createWhatsAppClient(config, binding) { return new Client(clientOptions(config, binding)); }
module.exports = { clientOptions, createWhatsAppClient };
