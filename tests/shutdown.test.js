const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createShutdown } = require('../src/shutdown');
const deferred = () => { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; };

test('repeated shutdown shares cleanup and releases the volume only after HTTP and clients stop', async () => {
    const browser = deferred(), http = deferred(), calls = [], logs = [];
    const shutdown = createShutdown({
        manager: { close: () => { calls.push('clients'); return browser.promise; } },
        registry: { release: async () => { calls.push('release'); } },
        transport: { close: () => { calls.push('transport'); } },
        closeHttp: () => { calls.push('http'); return http.promise; },
        setTimer: () => ({ unref() {} }), clearTimer: () => calls.push('timer_cleared'),
        logger: value => logs.push(JSON.parse(value)), exit: () => assert.fail('unexpected exit'),
    });
    const first = shutdown.stop(), second = shutdown.stop();
    assert.equal(first, second);
    assert.equal(shutdown.closing, true);
    await new Promise(resolve => setImmediate(resolve));
    browser.resolve(); await new Promise(resolve => setImmediate(resolve));
    assert.ok(!calls.includes('release'));
    http.resolve(); await first;
    assert.equal(calls.filter(value => value === 'transport').length, 1);
    assert.equal(calls.filter(value => value === 'clients').length, 1);
    assert.equal(calls.filter(value => value === 'release').length, 1);
    assert.deepEqual(logs.map(value => value.event), ['shutdown.started', 'shutdown.completed']);
});

test('a client that fails to close retains the volume lock and logs no raw error', async () => {
    const logs = [];
    let released = false;
    const shutdown = createShutdown({
        manager: { close: async () => { throw new Error('synthetic-private-credential'); } },
        registry: { release: async () => { released = true; } }, transport: { close() {} }, closeHttp: async () => {},
        setTimer: () => ({ unref() {} }), clearTimer() {}, logger: value => logs.push(JSON.parse(value)), exit() {},
    });
    await assert.rejects(shutdown.stop());
    assert.equal(released, false);
    assert.equal(logs.at(-1).event, 'shutdown.failed');
    assert.equal(logs.at(-1).lockPreserved, true);
    assert.ok(!JSON.stringify(logs).includes('synthetic-private-credential'));
});
