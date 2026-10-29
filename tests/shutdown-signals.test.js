const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

// Exercise Puppeteer's installed signal handlers with a short-lived Node process
// standing in for Chromium. No WhatsApp client, HTTP server or network is opened.
const child = `
const { launch } = require('@puppeteer/browsers');
const { Registry } = require('./src/registry');
const { clientOptions } = require('./src/whatsapp-client');
const { createShutdown, installShutdownSignals } = require('./src/shutdown');
(async () => {
    const registry = new Registry(process.env.TEST_SHUTDOWN_DIR);
    await registry.acquire();
    const options = clientOptions({ dataDir: process.env.TEST_SHUTDOWN_DIR, disableSandbox: false }, {
        integrationId: '00000000-0000-4000-8000-000000000001',
        connectionId: '00000000-0000-4000-8000-000000000002',
    }).puppeteer;
    const browser = launch({ executablePath: process.execPath,
        args: ['-e', 'setTimeout(() => process.exit(0), 3000)'],
        handleSIGINT: options.handleSIGINT, handleSIGTERM: options.handleSIGTERM,
        handleSIGHUP: options.handleSIGHUP,
    });
    const shutdown = createShutdown({ registry, transport: { close() {} }, closeHttp: async () => {},
        manager: { close: async () => {
            await new Promise(resolve => setTimeout(resolve, 50));
            await browser.close();
        } },
    });
    installShutdownSignals(shutdown);
    setTimeout(() => process.kill(process.pid, process.env.TEST_SHUTDOWN_SIGNAL), 20);
})().catch(() => { console.error('synthetic_shutdown_failed'); process.exitCode = 1; });
`;

for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
    test(`${signal} waits for browser cleanup and permits another start on the same volume`, async () => {
        const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'influare-whatsapp-signal-test-'));
        try {
            // Two starts also verify that the first signal released its lock.
            for (let attempt = 0; attempt < 2; attempt++) {
                const result = spawnSync(process.execPath, ['-e', child], {
                    cwd: path.resolve(__dirname, '..'), encoding: 'utf8', timeout: 10_000,
                    env: { ...process.env, TEST_SHUTDOWN_DIR: directory, TEST_SHUTDOWN_SIGNAL: signal },
                });
                assert.ifError(result.error);
                assert.equal(result.status, 0, `exit=${result.status}; ${result.stderr}`);
                const events = result.stdout.trim().split('\n').map(line => JSON.parse(line).event);
                assert.deepEqual(events, ['shutdown.started', 'shutdown.completed']);
                assert.deepEqual(await fs.readdir(directory), []);
            }
        } finally { await fs.rm(directory, { recursive: true, force: true }); }
    });
}
