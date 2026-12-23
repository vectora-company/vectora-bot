# Painel responsivo

O painel mantém conversas e aprovações nos canais. Até 768px usa navegação
inferior, de 769 a 1023px usa trilho e a partir de 1024px usa a barra lateral.

## Configuração concorrente

`GET /api/config` retorna a configuração e revisões de conteúdo por unidade
lógica. `PATCH /api/config` recebe a unidade, a revisão lida e as alterações
com valores originais e propostos. O servidor compara cada campo com o
conteúdo atual sob bloqueio entre processos, valida o documento completo e
grava por renomeação atômica. Arrays são tratados como valores ordenados.
Conflitos retornam 409 sem aplicar nenhuma alteração. Revisões são hashes
determinísticos do conteúdo persistido, independentes da versão do schema.

Todos os escritores devem usar `updateBotConfig` ou `applyConfigPatch`.
`saveBotConfig` exige a versão esperada para substituir um arquivo existente.
Uma falha abrupta pode deixar o diretório `<config>.lock`. Confira o PID
em `owner` e confirme que não há escritor ativo antes de removê-lo.

## Identidade e observabilidade

O operador local usa uma sessão de painel. O token compartilhado de API
representa um único principal administrativo e não identifica pessoas distintas.
Fluxos OAuth ficam vinculados à sessão iniciadora e são descartados se ela
expirar ou for encerrada. Fluxos em memória precisam ser reiniciados após
reinício do painel. A conta Vectora conectada à instância não substitui a
autorização da sessão do painel.

Os canais publicam conexão e heartbeat no SQLite compartilhado. Após 30 s sem
medição, o painel mostra estado desconhecido. A idade da fila depende de
timestamps disponíveis; itens anteriores à migração podem não tê-los. O painel
não presume que a presença de credenciais prove validade no provedor. A resposta
do binding nativo é medida pelo contrato da Engine. A disponibilidade do
provedor de modelo permanece desconhecida sem sondagem específica.

Idioma e tema são preferências por origem e navegador. Localhost e Tailscale
têm preferências independentes. Rascunhos ficam apenas na memória da aba.

## Verificação

Execute `bun run check` e `bun run test:browser`. Para preparar o navegador,
execute `bunx playwright install chromium --only-shell`. A suíte automatiza
larguras, idiomas, temas, navegação e conflito entre sessões. Teclado virtual,
leitor de tela e acesso Tailscale exigem verificação no ambiente real.
