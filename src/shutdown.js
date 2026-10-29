const { safeErrorDetails } = require('./errors');

function installShutdownSignals(shutdown, target = process) {
    const stop = () => { shutdown.stop().catch(() => target.exit(1)); };
    for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) target.on(signal, stop);
}

function createShutdown({ manager, registry, transport, closeHttp, logger = console.info,
    setTimer = setTimeout, clearTimer = clearTimeout, exit = code => process.exit(code) }) {
    let pending;
    function stop() {
        if (pending) return pending;
        logger(JSON.stringify({ event: 'shutdown.started' }));
        pending = Promise.resolve().then(async () => {
            const deadline = setTimer(() => {
                logger(JSON.stringify({ event: 'shutdown.timeout', lockPreserved: true }));
                exit(1);
            }, 15_000);
            deadline.unref?.();
            try {
                transport.close();
                // Both incoming and outgoing HTTP must stop before releasing the volume.
                await Promise.all([Promise.resolve().then(closeHttp), manager.close()]);
                await registry.release();
                clearTimer(deadline);
                logger(JSON.stringify({ event: 'shutdown.completed' }));
            } catch (error) {
                logger(JSON.stringify({ event: 'shutdown.failed', ...safeErrorDetails(error), lockPreserved: true }));
                throw error;
            }
        });
        return pending;
    }
    return { stop, get closing() { return Boolean(pending); } };
}

module.exports = { createShutdown, installShutdownSignals };
