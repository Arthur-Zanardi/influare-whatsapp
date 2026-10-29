const path = require('node:path');
const { Client, LocalAuth } = require('whatsapp-web.js');
function clientOptions(config, binding) {
    return {
        authStrategy: new LocalAuth({ clientId: binding.integrationId,
            // A replaced connection never opens the previous account's profile.
            dataPath: path.join(config.dataDir, 'profiles', binding.connectionId),
        }),
        webVersionCache: { type: 'local', path: path.join(config.dataDir, 'cache') },
        puppeteer: {
            headless: true,
            // The service must finish closing every session and release its lock.
            // Puppeteer's default SIGINT handler exits Node immediately (code 130).
            handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false,
            args: config.disableSandbox ? ['--no-sandbox', '--disable-setuid-sandbox'] : [],
        },
    };
}
function createWhatsAppClient(config, binding) { return new Client(clientOptions(config, binding)); }
module.exports = { clientOptions, createWhatsAppClient };
