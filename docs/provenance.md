# Proveniência e licenças

Inventário de origem de cada componente incorporado ao Vectora Bot, para a
distribuição ser revisável sem depender de memória. Atualize este arquivo
no mesmo PR de qualquer nova incorporação.

## Código próprio

O código do Vectora Bot é AGPL-3.0-only (`LICENSE`), copyright Bruno
Soares, salvo os arquivos adaptados abaixo.

## OpenBot (autorização comercial informada)

O proprietário informou possuir autorização comercial do OpenBot
(Synthetify Labs spółka z ograniczoną odpowiedzialnością; contato de
licenciamento em `NOTICE`). A atribuição é preservada em `NOTICE` e cada
arquivo adaptado carrega a origem no cabeçalho:

| Arquivo | Origem no bootstrap OpenBot |
| --- | --- |
| `src/telegram-updates.ts` | `src/backend/messaging/telegram/telegram-updates.ts` (parser, threadKey, placement, prefixos de callback, menção/reply/DM), reduzido ao contrato do host |
| `src/telegram-render.ts` | `src/backend/messaging/telegram/telegram-render.ts` (Markdown para HTML) e `src/backend/messaging/messaging-chunks.ts` (chunking) |
| `src/telegram-channel.ts` | Subconjunto de `src/backend/messaging/telegram/telegram-driver.ts` (post/edit/remove/react, teclado de aprovação, retry em 429) e deduplicação por `update_id` de `telegram-transport.ts`, reescritos sobre o ChannelAdapter do host |
| `src/telegram-api.ts` | Cliente novo sobre fetch nativo; só o comportamento de retry em 429 segue o driver acima |

Não foram incorporados chats, connect, orchestrator, `messaging-*`,
signal-protocol, remote, api ou apps do bootstrap, e nenhuma dependência
`effect` ou `@openbot/*` é importada. Os demais canais (GitHub, WhatsApp,
Slack, Discord), o runtime do host, sessões, aprovações, painel e CLI são
código próprio sobre os contratos da Engine. O histórico Git preserva a
importação anterior do bootstrap.

## Componentes do Vectora

Os componentes em `src/vectora-ui/` foram incorporados do frontend do
Vectora, revisão `f56c949cc482efeb755f22d7ee53576042a420fa`, sob
AGPL-3.0-only. A origem está indicada nos arquivos. Incluem primitivas de
settings, Button, Input, Textarea, Card e controle segmentado. Os imports
locais foram adaptados ao painel e a navegação específica do desktop foi
omitida. `src/vectora-render.ts` renderiza as primitivas em HTML no servidor;
os eventos continuam no cliente do painel. O tema em
`scripts/vectora-ui.css` é o arquivo `frontend/src/styles.css` do Vectora
transplantado literalmente (paleta dark/light, `@theme inline`, base e
scrollbar), revisão `d649fc7347a3e5a787498b6c99e05aae23627414`, com as
adaptações indicadas no cabeçalho do arquivo; as fontes JetBrains Mono em
`assets/` vieram de `frontend/public/fonts/` (OFL, licença junto).
`bun run ui:build` gera o CSS distribuído em `assets/vectora-ui.css`.
Ao atualizar as primitivas ou o tema, revise o diff contra a revisão do
Vectora e regenere o CSS.

## Dependências de runtime

| Dependência | Licença | Uso |
| --- | --- | --- |
| `@vectora-ai/engine` | AGPL-3.0-only | Binding TypeScript da Vectora Engine, consumido do checkout irmão `../engine` |
| `react`, `react-dom` | MIT | Renderização das primitivas do Vectora no servidor |
| `@radix-ui/react-slot` | MIT | Composição de elementos do Button |
| `class-variance-authority`, `clsx`, `tailwind-merge` | MIT | Variantes e composição de classes do Vectora |
| `zod` | MIT | Validação de configuração e payloads |
| `@whiskeysockets/baileys` | MIT | Protocolo do canal WhatsApp direto, sessão do operador |

Dependências de desenvolvimento (TypeScript, Vitest, tipos do Node) não
são redistribuídas no pacote.

## Identidade visual provisória

Logo, símbolo, banner, favicons e imagem social em `assets/` vieram de
`documentation/static/gh-bot/` e são provisórios, não marca permanente
(`assets/README.md`). Substituir pela identidade definitiva quando
aprovada, atualizando README, painel, metadados e manifestos de canal.

## Distribuição

O pacote publicado carrega `LICENSE` e `NOTICE`; o pacote standalone
embute também a licença da Engine junto ao binding. Nenhum segredo,
credencial ou sessão de canal é distribuído.
