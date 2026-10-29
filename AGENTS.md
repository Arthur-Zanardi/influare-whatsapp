# Instruções do influare-whatsapp

## Arquitetura
- Serviço independente de leitura do WhatsApp; regras de negócio, IA, RLS e aprovação pertencem ao Influare.
- Não acessar diretamente o banco do Influare nem adicionar envio de mensagens pelo WhatsApp.
- Uma sessão por integração, proprietário imutável, perfil separado por conexão. Nunca compartilhar cliente ou diretório entre usuários/processos.
- Preservar JavaScript/CommonJS e separar configuração, clientes, sessões, persistência, transporte e HTTP.
- Mudanças no contrato exigem verificar o repositório irmão e atualizar a documentação de implantação.

## Segurança e operação
- Nunca conectar contas reais, iniciar pareamento ou executar serviços sem autorização explícita.
- Nunca embutir segredos ou logar mensagens, nomes, QR Codes, credenciais ou arquivos de sessão.
- Controle aceita apenas backend autenticado. Validar IDs e confirmar vínculo no Influare antes de criar/restaurar cliente.
- Preservar IDs nativos, direção, conversa e participantes de mensagens recebidas e enviadas.
- Não abrir/migrar/remover a sessão global antiga automaticamente. Não usar perfis reais em testes.
- Não remover locks sem confirmar ausência de processos usando o volume. Não apagar diretórios de autenticação para recuperar falhas.
- Logout explícito deve afetar apenas a sessão indicada; shutdown fecha clientes sem revogar outras contas.
- Falhas de inicialização, QR, autenticação e entrega devem ser contidas por sessão. Toda Promise de evento precisa de tratamento.
- Não executar operações destrutivas no banco, commits, pushes, merges ou deploys sem autorização.

## Verificação e entrega
- Usar `node:test` com clientes e transporte simulados, sem Chromium ou rede real. Temporários devem ser exclusivos e nunca apontar para perfis reais.
- Investigar antes de alterar, preferir mudanças pequenas e justificar novas dependências.
- Informar arquivos alterados, comportamento, testes/resultados e limitações. Explicar decisões e trade-offs relevantes.
