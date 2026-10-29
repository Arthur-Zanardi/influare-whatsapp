const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { isBinding } = require('./contract');
const { serviceError } = require('./errors');

class Registry {
    constructor(dataDir) {
        this.dataDir = dataDir;
        this.file = path.join(dataDir, 'sessions.json');
        this.pending = Promise.resolve();
    }
    async acquire() {
        await fs.mkdir(this.dataDir, { recursive: true, mode: 0o700 });
        this.lock = await fs.open(path.join(this.dataDir, 'service.lock'), 'wx', 0o600);
        await this.lock.writeFile(String(process.pid));
    }
    async release() {
        if (!this.lock) return;
        await this.pending;
        await this.lock.close();
        await fs.unlink(path.join(this.dataDir, 'service.lock'));
        this.lock = null;
    }
    async load() {
        let content;
        try { content = await fs.readFile(this.file, 'utf8'); }
        catch (error) { if (error.code === 'ENOENT') return []; throw error; }
        let entries;
        try { entries = JSON.parse(content); }
        catch { throw serviceError('REGISTRY_INVALID'); }
        if (!Array.isArray(entries) || entries.some(x => !isBinding(x) || typeof x.enabled !== 'boolean') ||
            new Set(entries.map(x => x.integrationId)).size !== entries.length) throw serviceError('REGISTRY_INVALID');
        return entries;
    }
    save(entries) {
        // Serialize snapshots across sessions as well as atomic renames.
        const content = JSON.stringify(entries);
        const work = this.pending.catch(() => {}).then(async () => {
            await fs.mkdir(this.dataDir, { recursive: true, mode: 0o700 });
            const temporary = `${this.file}.${randomUUID()}.tmp`;
            const file = await fs.open(temporary, 'wx', 0o600);
            try { await file.writeFile(content); await file.sync(); }
            finally { await file.close(); }
            await fs.rename(temporary, this.file);
        });
        this.pending = work;
        return work;
    }
}
module.exports = { Registry };
