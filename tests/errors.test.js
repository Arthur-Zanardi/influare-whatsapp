const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { safeErrorDetails, clientInitializationError } = require('../src/errors');
const { loadConfig } = require('../src/config');

const env = { WHATSAPP_SERVICE_API_KEY: 'synthetic-control-key-'.repeat(2), WHATSAPP_WEBHOOK_SECRET: 'synthetic-webhook-key-'.repeat(2) };

test('startup errors have safe actionable details without raw errors or arbitrary codes', () => {
    const secret = 'synthetic-private-credential';
    for (const code of ['EEXIST', 'EACCES', 'EADDRINUSE', secret]) {
        const error = Object.assign(new Error(`data:image/png;base64,${secret}`), { code, path: secret, input: secret });
        const details = safeErrorDetails(error);
        assert.equal(details.code, code === secret ? 'UNKNOWN' : code);
        assert.equal(typeof details.message, 'string');
        assert.ok(!JSON.stringify(details).includes(secret));
        assert.ok(!JSON.stringify(details).includes('data:image'));
        assert.deepEqual(Object.keys(details).sort(), ['code', 'message']);
    }
});

test('invalid configuration reports its category without including the configured value', () => {
    assert.throws(() => loadConfig({}), { code: 'CONFIG_SECRETS' });
    assert.throws(() => loadConfig({ ...env, PORT: '-1' }), { code: 'CONFIG_PORT' });
    for (const value of ['synthetic-private-invalid-url', 'file:///private', 'http://user:synthetic-private-password@example.invalid']) {
        assert.throws(() => loadConfig({ ...env, INFLUARE_URL: value }), error => {
            assert.equal(error.code, 'CONFIG_URL');
            assert.ok(!error.message.includes(value));
            return true;
        });
    }
});

test('browser startup diagnostics keep useful categories without exposing third-party messages', () => {
    const privateData = 'synthetic-private-profile';
    for (const [message, code] of [
        ['No usable sandbox!', 'BROWSER_SANDBOX_ERROR'],
        ['Could not find Chrome', 'BROWSER_NOT_FOUND'],
        ['ProcessSingleton profile is in use', 'BROWSER_PROFILE_IN_USE'],
        ['error while loading shared libraries: example.so', 'BROWSER_DEPENDENCY_MISSING'],
        ['Navigation timed out', 'BROWSER_TIMEOUT'],
        ['unclassified failure', 'CLIENT_INITIALIZATION_FAILED'],
    ]) {
        const details = safeErrorDetails(clientInitializationError(new Error(`${message} ${privateData}`)));
        assert.equal(details.code, code);
        assert.ok(!JSON.stringify(details).includes(privateData));
    }
});

test('a locked temporary volume fails startup with a useful log and leaves its lock untouched', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'influare-whatsapp-startup-test-'));
    try {
        const lock = path.join(dir, 'service.lock');
        await fs.writeFile(lock, '12345', { mode: 0o600 });
        // The existing lock stops bootstrap before restoration, HTTP or Chromium.
        const result = spawnSync(process.execPath, ['server.js'], {
            cwd: path.resolve(__dirname, '..'), encoding: 'utf8', timeout: 10_000,
            env: { ...process.env, ...env, WHATSAPP_DATA_DIR: dir, PORT: '3001', INFLUARE_URL: 'http://example.invalid' },
        });
        assert.ifError(result.error);
        assert.equal(result.status, 1);
        assert.equal(result.stdout.trim(), '');
        const log = JSON.parse(result.stderr.trim());
        assert.equal(log.event, 'startup.failed');
        assert.equal(log.code, 'EEXIST');
        assert.ok(log.message.includes('service.lock'));
        assert.ok(!result.stderr.includes(env.WHATSAPP_SERVICE_API_KEY));
        assert.equal(await fs.readFile(lock, 'utf8'), '12345');
        assert.deepEqual(await fs.readdir(dir), ['service.lock']);
    } finally { await fs.rm(dir, { recursive: true, force: true }); }
});
