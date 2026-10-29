const MESSAGES = Object.freeze({
    CONFIG_SECRETS: 'Configure WHATSAPP_SERVICE_API_KEY e WHATSAPP_WEBHOOK_SECRET com valores diferentes de pelo menos 32 caracteres.',
    CONFIG_URL: 'INFLUARE_URL deve ser uma URL HTTP ou HTTPS válida, sem credenciais.',
    CONFIG_PORT: 'PORT deve ser um número inteiro entre 1 e 65535.',
    REGISTRY_INVALID: 'O registro sessions.json está inválido. Preserve os perfis e revise o arquivo antes de iniciar.',
    EEXIST: 'O diretório de sessões está bloqueado. Há outra instância em execução ou um service.lock de uma execução anterior. Confirme o encerramento de todos os processos antes de retirar somente o lock.',
    EACCES: 'Permissão negada para acessar os arquivos ou a porta do serviço.',
    EPERM: 'O sistema bloqueou uma operação necessária para iniciar o serviço. Verifique as permissões.',
    EADDRINUSE: 'A porta está em uso. Encerre a outra instância ou ajuste PORT.',
    EADDRNOTAVAIL: 'HOST não está disponível neste computador. Verifique a interface configurada.',
    WEBHOOK_HTTP_ERROR: 'O Influare recusou a entrega da mensagem. Verifique o código HTTP.',
    WEBHOOK_NETWORK_ERROR: 'Não foi possível alcançar o webhook do Influare.',
    WEBHOOK_TIMEOUT: 'O webhook do Influare não respondeu dentro do prazo.',
    VALIDATION_HTTP_ERROR: 'O Influare recusou a validação da sessão. Verifique o código HTTP.',
    VALIDATION_RESPONSE_INVALID: 'O Influare retornou uma validação de sessão inválida.',
    CONNECTION_DISABLED: 'O Influare não autorizou esta conexão: ela foi revogada ou substituída.',
    SERVICE_STOPPING: 'A operação foi interrompida pelo encerramento do serviço.',
    CLIENT_INITIALIZATION_FAILED: 'O cliente WhatsApp não conseguiu iniciar.',
    BROWSER_NOT_FOUND: 'O Chromium necessário ao cliente WhatsApp não foi encontrado.',
    BROWSER_SANDBOX_ERROR: 'O sistema impediu a inicialização do sandbox do Chromium.',
    BROWSER_PROFILE_IN_USE: 'Outro Chromium ainda está usando o perfil desta conexão.',
    BROWSER_DEPENDENCY_MISSING: 'Falta uma biblioteca do sistema necessária ao Chromium.',
    BROWSER_TIMEOUT: 'O Chromium excedeu o prazo de inicialização ou navegação.',
    MESSAGE_ID_MISSING: 'A mensagem não possui um ID nativo válido.',
    MESSAGE_CONTEXT_INVALID: 'A mensagem não possui identificadores de conversa ou participantes válidos.',
    MESSAGE_PROCESSING_FAILED: 'Falha ao preparar a mensagem para entrega ao Influare.',
    UNKNOWN: 'Falha interna ao iniciar o serviço.',
});

const NETWORK_CODES = new Set(['ECONNREFUSED', 'ECONNRESET', 'ENOTFOUND', 'EHOSTUNREACH', 'ENETUNREACH', 'ETIMEDOUT', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_SOCKET']);

function serviceError(code) {
    return Object.assign(new Error(MESSAGES[code]), { code });
}

// Never log raw errors: their message, path, URL or stack can contain private data.
function safeErrorDetails(error) {
    const code = typeof error?.code === 'string' && Object.hasOwn(MESSAGES, error.code) ? error.code : 'UNKNOWN';
    const details = { code, message: MESSAGES[code] };
    if (['WEBHOOK_HTTP_ERROR', 'VALIDATION_HTTP_ERROR'].includes(code) && Number.isInteger(error.httpStatus) && error.httpStatus >= 300 && error.httpStatus <= 599) details.httpStatus = error.httpStatus;
    if (code === 'WEBHOOK_NETWORK_ERROR' && NETWORK_CODES.has(error.networkCode)) details.networkCode = error.networkCode;
    return details;
}

function webhookNetworkError(error) {
    const timeout = ['TimeoutError', 'AbortError'].includes(error?.name);
    return Object.assign(serviceError(timeout ? 'WEBHOOK_TIMEOUT' : 'WEBHOOK_NETWORK_ERROR'), {
        networkCode: NETWORK_CODES.has(error?.cause?.code) ? error.cause.code : undefined,
    });
}

function clientInitializationError(error) {
    // Match known failure categories internally; never log third-party error text.
    const message = typeof error?.message === 'string' ? error.message : '';
    const patterns = [
        ['BROWSER_SANDBOX_ERROR', /No usable sandbox|Running as root without --no-sandbox|SUID sandbox|Failed to move to new namespace/i],
        ['BROWSER_PROFILE_IN_USE', /ProcessSingleton|SingletonLock|user data directory.*(?:in use|already)|profile.*(?:in use|already)/i],
        ['BROWSER_NOT_FOUND', /Could not find (?:Chrome|Chromium)|executable.*(?:doesn.t exist|not found)|Browser was not found|spawn.*ENOENT/i],
        ['BROWSER_DEPENDENCY_MISSING', /error while loading shared libraries/i],
        ['BROWSER_TIMEOUT', /timed out|timeout/i],
    ];
    return serviceError(patterns.find(([, pattern]) => pattern.test(message))?.[0] || 'CLIENT_INITIALIZATION_FAILED');
}

module.exports = { serviceError, safeErrorDetails, webhookNetworkError, clientInitializationError };
