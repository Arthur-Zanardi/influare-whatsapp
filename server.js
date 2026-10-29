const { loadConfig } = require('./src/config');
const { Registry } = require('./src/registry');
const { createWhatsAppClient } = require('./src/whatsapp-client');
const { createTransport } = require('./src/transport');
const { SessionManager } = require('./src/session-manager');
const { createApp } = require('./src/app');
const { safeErrorDetails } = require('./src/errors');
const { createShutdown } = require('./src/shutdown');
const qrcode = require('qrcode');

async function main() {
    process.umask(0o077);
    const config = loadConfig();
    const registry = new Registry(config.dataDir);
    await registry.acquire();
    const transport = createTransport(config);
    const manager = new SessionManager({ registry,
        createClient: binding => createWhatsAppClient(config, binding),
        toDataURL: qr => qrcode.toDataURL(qr),
        validate: transport.validate, deliver: transport.deliver,
    });
    let server;
    const shutdown = createShutdown({ manager, registry, transport, closeHttp: () => {
        if (!server) return;
        return new Promise((resolve, reject) => server.close(error => {
            if (error && error.code !== 'ERR_SERVER_NOT_RUNNING') reject(error);
            else resolve();
        }));
    } });
    // Repeated Ctrl+C waits for the same cleanup rather than killing it midway.
    process.on('SIGINT', () => shutdown.stop().catch(() => process.exit(1)));
    process.on('SIGTERM', () => shutdown.stop().catch(() => process.exit(1)));
    try {
        await manager.restore();
        if (shutdown.closing) return;
        server = createApp({ manager, apiKey: config.apiKey }).listen(config.port, config.host);
        server.on('error', error => {
            console.error(JSON.stringify({ event: 'http.failed', ...safeErrorDetails(error) }));
            process.exitCode = 1;
            shutdown.stop().catch(() => process.exit(1));
        });
        server.on('listening', () => console.info(JSON.stringify({ event: 'http.listening', port: config.port })));
    } catch (error) { await shutdown.stop(); throw error; }
}

if (require.main === module) {
    main().catch(error => {
        console.error(JSON.stringify({ event: 'startup.failed', ...safeErrorDetails(error) }));
        process.exitCode = 1;
    });
}
module.exports = { main };
