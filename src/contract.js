const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function isBinding(value) {
    return value && ['ownerId', 'integrationId', 'connectionId'].every(key => typeof value[key] === 'string' && UUID.test(value[key]));
}
function sameBinding(a, b) {
    return a.ownerId === b.ownerId && a.integrationId === b.integrationId && a.connectionId === b.connectionId;
}
function httpError(status, code) { return Object.assign(new Error(code), { status, code }); }
module.exports = { UUID, isBinding, sameBinding, httpError };
