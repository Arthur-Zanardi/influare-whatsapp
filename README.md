# influare-whatsapp

Serviço central de leitura do WhatsApp para a Influare. Uma sessão isolada por integração/usuário, sem acesso direto ao banco da aplicação. Não envia mensagens pelo WhatsApp.

## Executar

Node 22 ou superior e dependências do Chromium disponíveis no sistema. As dependências são as já declaradas no projeto; nenhuma biblioteca nova foi adicionada.

Forneça variáveis ao processo pelo ambiente ou use o suporte `--env-file` do Node com um arquivo privado criado pelo operador. O serviço não carrega `.env` automaticamente.

| Variável | Descrição |
|---|---|
| `WHATSAPP_SERVICE_API_KEY` | Chave de controle, pelo menos 32 caracteres |
| `WHATSAPP_WEBHOOK_SECRET` | Outra chave, diferente, pelo menos 32 caracteres |
| `INFLUARE_URL` | Origem interna do backend, padrão `http://127.0.0.1:3000` |
| `WHATSAPP_DATA_DIR` | Volume persistente exclusivo, padrão `.data/whatsapp` |
| `HOST` | Padrão `127.0.0.1`; em container configure a interface adequada e rede privada |
| `PORT` | Padrão `3001` |
| `WHATSAPP_DISABLE_SANDBOX` | Padrão false; true apenas com isolamento equivalente no sistema/container |

Configure as mesmas chaves no Influare, com `WHATSAPP_SERVICE_URL` apontando para este serviço e `APP_URL` correspondendo à origem pública do navegador. Em seguida, `npm start` inicia o serviço. Isso não faz parte dos testes e requer autorização para conectar contas reais.

Se as variáveis estiverem em `.env`, inicie com `node --env-file=.env server.js`. O `npm start` pressupõe que as variáveis já estejam exportadas no terminal.

Falhas de inicialização incluem `event`, `code` e uma mensagem segura. `EEXIST` indica bloqueio do diretório de sessões; `EADDRINUSE`, porta ocupada; `CONFIG_SECRETS`, chaves ausentes/inválidas; `REGISTRY_INVALID`, registro inválido. O log não inclui o erro bruto nem valores das variáveis. Não apague perfis ou `sessions.json` para contornar uma falha.

`session.connected` confirma a conexão com o WhatsApp. A entrega ao Influare é uma etapa separada. Se aparecer `message.delivery_failed`, o campo `code` distingue falha de preparação (`MESSAGE_*`), rede (`WEBHOOK_NETWORK_ERROR`, com `networkCode` quando conhecido), prazo excedido (`WEBHOOK_TIMEOUT`) ou recusa da aplicação (`WEBHOOK_HTTP_ERROR`, com `httpStatus`). HTTP 400 indica mensagem incompatível com o contrato; 401, segredo rejeitado; 403, vínculo revogado ou substituído; 500, falha na ingestão; 503, aplicação indisponível/não configurada. Os logs não contêm nomes, texto, IDs de participantes, corpo da resposta ou chaves. Uma falha de entrega não desconecta as outras sessões nem cria retry automático.

## Compatibilidade das mensagens

Algumas versões do WhatsApp Web expõem o ID nativo como `$1`, em vez de `_serialized`, problema documentado no [PR da biblioteca](https://github.com/wwebjs/whatsapp-web.js/pull/201832). O adaptador `src/message.js` aceita ambos os formatos, preserva o ID completo e recupera conversa, remetente e destinatário do `Message.rawData` quando a biblioteca não preenche os campos públicos. O nome do contato é opcional: uma falha nessa consulta usa o ID do remetente e não impede a entrega.

Não há alteração em `node_modules`, geração de ID por texto/horário ou uso da parte curta do ID como substituto. Mensagens sem identidade suficiente continuam rejeitadas. Os testes usam a classe `Message` da dependência instalada com dados sintéticos, incluindo recebidas, enviadas, grupos e os dois formatos de ID.

## Sessões e API

O navegador nunca acessa este serviço diretamente. POST/GET/DELETE `/api/sessions/:integrationId` exigem `Authorization: Bearer <WHATSAPP_SERVICE_API_KEY>`. POST/DELETE recebem `{ ownerId, integrationId, connectionId }`; GET recebe ownerId/connectionId na query. IDs devem ser UUIDs. Propriedade de sessão existente é imutável. A chave é de um backend confiável e não pode ser entregue a usuários finais.

Resposta: `{ status, qr }`, com status disconnected/initializing/qr_ready/connected/reconnecting/error. QR é PNG Data URL ou null, mantido apenas na memória. Respostas não são cacheadas e CORS aberto foi removido. A rota global antiga retorna 410.

Antes de conectar/restaurar, o serviço valida o vínculo em `POST /api/whatsapp/session` no Influare. Mensagens seguem para `POST /api/whatsapp`, ambas usando `x-api-key: <WHATSAPP_WEBHOOK_SECRET>`. O contrato completo e a implantação coordenada estão em `../influare/docs/whatsapp.md`.

Perfis ficam em `WHATSAPP_DATA_DIR/profiles/<connectionId>/session-<integrationId>`. Registro `sessions.json` é escrito por rename atômico, arquivo 0600; diretório privado 0700 e umask 0077. A sessão global `.wwebjs_auth/session` nunca é aberta ou migrada automaticamente.

Execute uma única instância por volume. `service.lock` bloqueia outra instância. Após encerramento normal, o lock é liberado. Após queda abrupta, verifique que nenhum processo ou Chromium ainda usa o volume antes de remover manualmente **somente o lock**. O serviço falha fechado, sem apagar ou recuperar automaticamente perfis. Não use volumes/perfis compartilhados entre réplicas.

Quedas transitórias usam delays de 2, 5 e 15 segundos; logout e falha de autenticação exigem intervenção/novo pareamento. Ao desconectar, apenas o perfil correspondente recebe logout. Encerramento do processo preserva autenticação válida para restauração. Logs incluem eventos e IDs de integração, nunca nomes, corpo, QR ou chaves.

Ao usar Ctrl+C, aguarde `shutdown.completed` e o retorno ao prompt. Sinais repetidos aguardam o mesmo encerramento. Requisições HTTP pendentes são canceladas, os clientes e o servidor são fechados, e só depois o lock é liberado. Se aparecer `shutdown.timeout` ou `shutdown.failed`, o bloqueio permanece para impedir que outro processo reutilize um perfil cujo fechamento não foi confirmado. Nenhum perfil é apagado para resolver esse estado.

O serviço controla SIGINT (Ctrl+C), SIGTERM e SIGHUP. Os handlers próprios do Puppeteer ficam desativados: o handler padrão de Ctrl+C encerraria o Node com código 130 antes da limpeza assíncrona e poderia deixar `service.lock` para trás. Os testes exercitam os handlers da biblioteca instalada com um processo Node simulando o Chromium, incluindo dois ciclos de iniciar/parar no mesmo diretório temporário.

Para reiniciar no desenvolvimento:

1. Mantenha o Influare (`npm run dev`, no outro terminal) rodando.
2. No terminal do microserviço, pressione **Ctrl+C**. Ctrl+Z apenas suspende o processo e não libera a sessão.
3. Aguarde `shutdown.started`, depois `shutdown.completed` e o retorno ao prompt. O encerramento tem um prazo de 15 segundos.
4. Na pasta `influare-whatsapp`, execute novamente `node --env-file=.env server.js` e aguarde `http.listening`.

Parar o processo preserva o pareamento para restauração. O botão **Desconectar WhatsApp** na aplicação revoga o vínculo e faz logout; não é necessário usá-lo para reiniciar o microserviço. Queda abrupta, SIGKILL ou falha ao fechar o Chromium ainda podem deixar o lock. Nesse caso, confirme a ausência de processos usando o volume antes de arquivar somente o lock; não apague os perfis nem `sessions.json`.

`session.restore_suspended` inclui a categoria da falha. Um vínculo revogado gera `CONNECTION_DISABLED`; indisponibilidade HTTP gera `VALIDATION_HTTP_ERROR`; falhas de inicialização geram `CLIENT_INITIALIZATION_FAILED` ou uma categoria `BROWSER_*`. Inicie o Influare antes do microserviço para que a validação de restauração possa ocorrer. Reconexão e esgotamento das tentativas descrevem uma tentativa; um `session.connected` posterior pode ser de uma nova tentativa manual da mesma integração.

## Testes e limites

`npm test` usa `node:test`, clientes simulados e diretórios temporários exclusivos. Não inicia serviços, não abre portas, não executa Chromium nem conecta contas reais. Os testes HTTP exercitam o Express com requisições em memória.

Entrega é best effort, sem fila durável nem retry HTTP; timeout de 180 segundos. Falhas não interrompem outras sessões. A análise permanece síncrona no Influare. Não há garantia de recuperar mensagens perdidas durante indisponibilidade nem capacidade de produção definida sem medição. Perfis são credenciais sensíveis: não versionar, publicar ou reutilizar em fixtures.
