const { serviceError, webhookNetworkError } = require('./errors');

function createTransport(config, fetchImpl = fetch) {
    const stopping = new AbortController();
    async function post(path, body, timeout) {
        if (stopping.signal.aborted) throw serviceError('SERVICE_STOPPING');
        return fetchImpl(`${config.appUrl}${path}`, {
            method: 'POST', headers: { 'Content-Type': 'application/json', 'x-api-key': config.webhookSecret },
            body: JSON.stringify(body), signal: AbortSignal.any([AbortSignal.timeout(timeout), stopping.signal]),
        });
    }
    function requestFailure(error) { return stopping.signal.aborted ? serviceError('SERVICE_STOPPING') : webhookNetworkError(error); }
    return {
        async validate(binding) {
            let response;
            try { response = await post('/api/whatsapp/session', binding, 10_000); }
            catch (error) { throw requestFailure(error); }
            if (response.status === 403) return false;
            if (!response.ok) throw Object.assign(serviceError('VALIDATION_HTTP_ERROR'), { httpStatus: response.status });
            let result;
            try { result = await response.json(); }
            catch { throw serviceError('VALIDATION_RESPONSE_INVALID'); }
            if (typeof result?.enabled !== 'boolean') throw serviceError('VALIDATION_RESPONSE_INVALID');
            return result.enabled;
        },
        async deliver(payload) {
            // Best effort in v1; no durable queue or automatic HTTP retry.
            let response;
            try { response = await post('/api/whatsapp', payload, 180_000); }
            catch (error) { throw requestFailure(error); }
            if (!response.ok) throw Object.assign(serviceError('WEBHOOK_HTTP_ERROR'), { httpStatus: response.status });
        },
        close() { stopping.abort(); },
    };
}
module.exports = { createTransport };

