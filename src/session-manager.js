const { sameBinding, httpError } = require('./contract');
const { serviceError, safeErrorDetails, clientInitializationError } = require('./errors');
const { normalizeMessage } = require('./message');

class SessionManager {
    constructor({ registry, createClient, toDataURL, validate, deliver, logger = console.info, setTimer = setTimeout, clearTimer = clearTimeout }) {
        Object.assign(this, { registry, createClient, toDataURL, validate, deliver, logger, setTimer, clearTimer });
        this.sessions = new Map();
        this.locks = new Map();
        this.closed = false;
    }

    log(entry, event, details = {}) {
        this.logger(JSON.stringify({ event, integrationId: entry.integrationId, ...details }));
    }

    serial(id, task) {
        const next = (this.locks.get(id) || Promise.resolve()).catch(() => {}).then(task);
        this.locks.set(id, next);
        return next.finally(() => { if (this.locks.get(id) === next) this.locks.delete(id); });
    }

    persist() {
        return this.registry.save([...this.sessions.values()].map(({ ownerId, integrationId, connectionId, enabled }) => ({ ownerId, integrationId, connectionId, enabled })));
    }

    view(entry) {
        return { status: entry.state, qr: entry.state === 'qr_ready' ? entry.qr : null };
    }

    async restore() {
        for (const binding of await this.registry.load()) {
            this.sessions.set(binding.integrationId, { ...binding, state: 'disconnected', client: null, qr: null, attempt: 0 });
        }
        for (const entry of this.sessions.values()) {
            if (!entry.enabled) continue;
            try { await this.connect(entry); }
            catch (error) { entry.state = 'error'; this.log(entry, 'session.restore_suspended', safeErrorDetails(error)); }
        }
    }

    connect(binding) {
        return this.serial(binding.integrationId, async () => {
            if (this.closed) throw httpError(503, 'shutting_down');
            let entry = this.sessions.get(binding.integrationId);
            if (entry && entry.ownerId !== binding.ownerId) throw httpError(403, 'owner_mismatch');
            if (!await this.validate(binding)) throw Object.assign(serviceError('CONNECTION_DISABLED'), { status: 403 });
            if (this.closed) throw httpError(503, 'shutting_down');
            if (entry && sameBinding(entry, binding) && entry.enabled && ['initializing', 'qr_ready', 'connected', 'reconnecting'].includes(entry.state)) return this.view(entry);
            if (entry) await this.stop(entry);
            if (this.closed) throw httpError(503, 'shutting_down');
            entry = { ownerId: binding.ownerId, integrationId: binding.integrationId, connectionId: binding.connectionId, enabled: true, state: 'initializing', client: null, qr: null, attempt: 0 };
            this.sessions.set(entry.integrationId, entry);
            try { await this.persist(); }
            catch (error) { entry.state = 'error'; throw error; }
            this.start(entry);
            return this.view(entry);
        });
    }

    status(binding) {
        return this.serial(binding.integrationId, () => {
            const entry = this.sessions.get(binding.integrationId);
            if (!entry) return { status: 'disconnected', qr: null };
            if (!sameBinding(entry, binding)) throw httpError(403, 'binding_mismatch');
            return this.view(entry);
        });
    }

    disconnect(binding) {
        return this.serial(binding.integrationId, async () => {
            const entry = this.sessions.get(binding.integrationId);
            if (!entry) return { status: 'disconnected', qr: null };
            if (!sameBinding(entry, binding)) throw httpError(403, 'binding_mismatch');
            entry.enabled = false;
            entry.state = 'disconnected';
            entry.qr = null;
            try { await this.persist(); }
            finally { await this.stop(entry, true); }
            this.log(entry, 'session.disconnected');
            return this.view(entry);
        });
    }

    async stop(entry, logout = false) {
        if (entry.timer) this.clearTimer(entry.timer);
        entry.timer = null;
        const client = entry.client;
        entry.live = false;
        entry.qr = null;
        if (!client) return;
        try { if (logout) await client.logout(); }
        finally {
            await client.destroy();
            // initialize may still be allocating a browser; its completion closes it.
            if (entry.initialization) await entry.initialization;
            await client.destroy();
            entry.client = null;
        }
    }

    start(entry) {
        let client;
        try { client = this.createClient(entry); }
        catch (error) { this.retry(entry, clientInitializationError(error)); return; }
        entry.client = client;
        entry.live = true;
        const active = () => !this.closed && entry.enabled && entry.live && entry.client === client;
        let qrRevision = 0;
        client.on('qr', qr => {
            const revision = ++qrRevision;
            Promise.resolve().then(() => this.toDataURL(qr)).then(data => {
                if (active() && revision === qrRevision && entry.state !== 'connected') {
                    entry.qr = data; entry.state = 'qr_ready';
                }
            }).catch(() => { if (active()) this.terminal(entry, 'session.qr_failed'); });
        });
        client.on('ready', () => {
            if (!active()) return;
            qrRevision++;
            entry.state = 'connected'; entry.qr = null; entry.attempt = 0;
            this.log(entry, 'session.connected');
        });
        client.on('auth_failure', () => { if (active()) this.terminal(entry, 'session.auth_failed'); });
        client.on('disconnected', reason => {
            if (!active()) return;
            if (['LOGOUT', 'UNPAIRED', 'UNPAIRED_IDLE'].includes(reason)) this.terminal(entry, 'session.logged_out');
            else this.retry(entry);
        });
        client.on('message_create', message => {
            this.message(entry, client, message, active).catch(error => {
                const details = safeErrorDetails(error);
                this.log(entry, 'message.delivery_failed', details.code === 'UNKNOWN' ? safeErrorDetails(serviceError('MESSAGE_PROCESSING_FAILED')) : details);
            });
        });
        entry.initialization = Promise.resolve().then(() => client.initialize()).catch(error => {
            if (active()) this.retry(entry, clientInitializationError(error));
        }).then(async () => {
            if (!active()) await client.destroy();
        }).catch(() => this.log(entry, 'session.cleanup_failed'));
    }

    terminal(entry, event) {
        entry.state = 'error'; entry.qr = null; entry.live = false;
        this.log(entry, event);
        this.serial(entry.integrationId, () => this.stop(entry)).catch(() => this.log(entry, 'session.cleanup_failed'));
    }

    retry(entry, error) {
        if (entry.timer || this.closed || !entry.enabled) return;
        entry.qr = null; entry.live = false;
        const delay = [2000, 5000, 15000][entry.attempt++];
        if (!delay) { this.terminal(entry, 'session.retries_exhausted'); return; }
        entry.state = 'reconnecting';
        entry.timer = this.setTimer(() => {
            entry.timer = null;
            this.serial(entry.integrationId, async () => {
                if (this.closed || !entry.enabled || this.sessions.get(entry.integrationId) !== entry) return;
                await this.stop(entry);
                if (this.closed || !entry.enabled) return;
                if (!await this.validate(entry)) { entry.enabled = false; entry.state = 'disconnected'; await this.persist(); return; }
                if (this.closed || !entry.enabled) return;
                this.start(entry);
            }).catch(failure => this.retry(entry, failure));
        }, delay);
        this.log(entry, 'session.reconnecting', error ? safeErrorDetails(error) : {});
    }

    async message(entry, client, msg, active) {
        if (!active()) return;
        const message = normalizeMessage(msg, client.info?.wid);
        if (!message) return;
        let name = message.senderId;
        try {
            const contact = typeof client.getContactById === 'function'
                ? await client.getContactById(message.senderId) : await msg.getContact();
            name = [contact.name, contact.pushname].find(value => typeof value === 'string' && value.trim()) || name;
        }
        catch { /* Keep the stable ID when the contact cannot be read. */ }
        if (!active()) return;
        await this.deliver({
            ownerId: entry.ownerId, integrationId: entry.integrationId, connectionId: entry.connectionId,
            ...message, from: name.slice(0, 200),
        });
    }

    async close() {
        this.closed = true;
        await Promise.all([...this.sessions.values()].map(entry => this.serial(entry.integrationId, () => this.stop(entry))));
    }
}

module.exports = { SessionManager };
