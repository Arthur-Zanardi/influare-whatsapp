const express = require('express');
const { createHash, timingSafeEqual } = require('node:crypto');
const { isBinding, httpError } = require('./contract');
function createApp({ manager, apiKey }) {
    const app = express();
    app.disable('x-powered-by');
    app.use((_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
    app.get('/api/conectar-whatsapp', (_req, res) => res.status(410).json({ error: 'legacy_endpoint_disabled' }));
    app.use('/api/sessions', (req, res, next) => {
        const hash = text => createHash('sha256').update(text).digest();
        if (!timingSafeEqual(hash(req.get('authorization') || ''), hash(`Bearer ${apiKey}`))) return res.status(401).json({ error: 'unauthorized' });
        next();
    });
    app.use(express.json({ limit: '4kb' }));
    function binding(req) {
        const value = req.method === 'GET' ? req.query : req.body;
        if (value?.integrationId !== undefined && value.integrationId !== req.params.integrationId) throw httpError(400, 'invalid_binding');
        const result = { ...value, integrationId: req.params.integrationId };
        if (!isBinding(result)) throw httpError(400, 'invalid_binding');
        return { ownerId: result.ownerId, integrationId: result.integrationId, connectionId: result.connectionId };
    }
    app.post('/api/sessions/:integrationId', async (req, res) => res.json(await manager.connect(binding(req))));
    app.get('/api/sessions/:integrationId', async (req, res) => res.json(await manager.status(binding(req))));
    app.delete('/api/sessions/:integrationId', async (req, res) => res.json(await manager.disconnect(binding(req))));
    app.use((error, _req, res, _next) => {
        const status = error.status >= 400 && error.status < 600 ? error.status : 503;
        res.status(status).json({ error: typeof error.code === 'string' && error.status ? error.code : 'service_unavailable' });
    });
    return app;
}
module.exports = { createApp };
