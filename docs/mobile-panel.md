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

O operador local tem identidade estável persistida em arquivo 0600 ao lado das
credenciais, sem expor token nem CSRF. Conectar ou desconectar a conta Vectora
muda a identidade da sessão; rascunhos e campos de senha da aba são descartados
na troca, inclusive quando ela acontece em outra aba e é detectada na leitura
periódica de sessão. O token compartilhado de API representa um único principal
administrativo e não identifica pessoas distintas.

Fluxos OAuth ficam vinculados à identidade iniciadora e persistidos em arquivo
0600 com estado, provedor, expiração e verificador. Após reinício do painel,
fluxos pendentes dentro da validade retomam a consulta ao broker; expirados
viram `expired`, cancelamento é persistido e só a mesma identidade consulta ou
cancela. Outra conta não conclui nem enxerga o fluxo.

Os canais publicam conexão e heartbeat no SQLite compartilhado. Cada indicador
declara fonte, instante, TTL e estado de coleta (`fresh`, `stale` ou `missing`).
Após 30 s sem medição, o painel mostra estado desconhecido. A fila declara
tamanho, item mais antigo, idade em milissegundos e se há timestamp desconhecido;
fila vazia não tem idade. O painel
não presume que a presença de credenciais prove validade no provedor. A resposta
do binding nativo é medida pelo contrato da Engine. A disponibilidade do
provedor de modelo permanece desconhecida sem sondagem específica.

Idioma e tema são preferências por origem e navegador. Localhost e Tailscale
têm preferências independentes. Rascunhos ficam apenas na memória da aba.

## Verificação

Execute `bun run check` e `bun run test:browser`. Para preparar o navegador,
execute `bunx playwright install chromium --only-shell`. A suíte automatiza
larguras, idiomas, temas, navegação, conflito entre sessões, edição durante
request com resposta atrasada, contraste medido nos dois temas, zoom de 200%
e overflow interno de cada seção. Teclado virtual, leitor de tela e acesso
Tailscale no aparelho real exigem verificação manual registrada no PR.
