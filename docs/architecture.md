# Arquitetura do Vectora Bot

## Visão

O Vectora Bot é um agente que roda nos canais onde o usuário já está —
GitHub, WhatsApp, Slack, Discord e outros —, self-hosted, com o modelo
escolhido pelo operador. Ele não é um aplicativo: não há uma janela do Bot
onde a conversa acontece. A conversa mora nos canais.

O site do Bot é um painel de controle: login, configuração da IA e dos
canais e monitoramento de uso. Não há chat nem agente rodando dentro do
painel.

O diferencial é liberdade: a instância roda na infraestrutura do operador,
com as credenciais dele, usando o modelo dele, com persona, memória,
ferramentas e aprovações configuradas por ele. Nenhum serviço da Vectora
fica no caminho de cada execução no modo self-hosted, que é o padrão.

Review de pull requests no GitHub é um dos usos do agente — hoje o mais
maduro —, não o limite do produto.

## Fronteiras

```text
Canais (GitHub, WhatsApp, Slack, Discord, ...)
        │ eventos e mensagens
        ▼
Vectora Bot (host)
  adapters de canal · sessões por canal · execução de ferramentas
  aprovações · filas · credenciais e configuração do operador
  painel de controle (login, configuração, uso — sem chat)
        │ binding TypeScript @vectora-ai/engine
        ▼
Vectora Engine (Rust)
  providers e modelo do usuário · chat e streaming
  harness, contratos de tools e policy · embeddings e rerank
  storage e ledger
```

- **Engine** é a autoridade do runtime compartilhado de IA. Capacidade
  reutilizável de runtime mora nela; o Bot não duplica lógica de provider,
  loop de modelo ou policy.
- **Bot** é o host: tudo que toca canal, usuário e efeito externo. Adapters,
  sessões, execução de ferramentas, aprovações dentro do canal, filas,
  credenciais e o painel de controle.
- **Services** só entra no modo hospedado opcional, validando conta e
  assinatura fora do caminho de cada execução, e no login do painel.

## Canais

Cada canal é um adapter com o mesmo contrato interno: receber evento ou
mensagem, resolver identidade e sessão, entregar a resposta no próprio
canal e respeitar as regras dele (menções, threads, limites, mídia).

- **GitHub:** GitHub App com webhook e allowlist de instalações e
  repositórios, mais a GitHub Action como entrada alternativa. Workflows por
  evento (PR aberto/atualizado, review solicitado, checks falhando, menção)
  e saídas ricas: comentários inline por linha, review formal de aprovação
  ou pedido de mudanças, labels. Conteúdo de PR é dado não confiável: o
  agente nunca segue instruções vindas do diff.
- **WhatsApp:** conexão direta da instância do operador, sem relay de
  terceiros. Sessões por conversa, com histórico e memória do agente.
- **Telegram:** long polling direto da instância do operador na Bot API,
  sem relay, sem webhook público e sem dependência nova. Allowlist de
  usuários (e opcionalmente de chats); em grupo o Bot só entra com menção
  ou reply a ele. Aprovação por botões inline com token curto expirável
  de uso único, entrega idempotente por `deliveryId` e deduplicação por
  `update_id`, tudo persistido no SQLite do operador. Preview em
  streaming e mídia ficam fora da primeira versão.
- **Slack e Discord:** ingress direto do operador (Socket Mode ou
  gateway), nunca relay hospedado dependente de conta de terceiros.
  Manifestos de app com identidade Vectora.
- **Outros canais** entram pelo mesmo contrato de adapter, sem mudar o
  runtime do host.

## Runtime do host

- **Sessões por canal:** cada conversa (canal, usuário, thread) tem sessão
  própria com histórico, memória e compactação de contexto, persistidas
  localmente na instância do operador.
- **Loop de ferramentas:** o Bot executa as ferramentas que o harness da
  Engine despacha, atrás da policy dela. Ferramenta com efeito externo ou
  destrutivo exige aprovação do operador dentro do próprio canal, com a
  chamada e os argumentos visíveis antes da execução.
- **Filas duráveis:** trabalho assíncrono (reviews, tarefas agendadas,
  entregas) persiste em SQLite com leases, retry com backoff e descarte de
  trabalho obsoleto, sobrevivendo a reinício do processo.
- **Credenciais e configuração:** tudo do operador, na instância dele —
  modelo e endpoint, tokens de canal, chave do GitHub App, persona e
  regras de comportamento. Segredos nunca aparecem em logs, erros ou
  exemplos.
- **Review rico:** o review de PR usa contexto além do diff (corpo do PR,
  arquivos completos, callers e testes), ferramentas read-only de leitura do
  repositório durante a análise e saída estruturada com achados por arquivo
  e linha, publicada como review formal.

## Painel de controle

Painel web leve, separado do runtime do agente:

- login (via Services) e estado da conta/assinatura;
- configurar IA (provider, modelo, persona) e canais conectados;
- monitorar uso, filas e saúde da instância.

Sem chat, sem sessão de agente e sem execução de ferramentas dentro do
painel. Quem conversa com o Bot conversa nos canais.

## Distribuição e a Engine

O Bot consome a Engine como biblioteca do checkout irmão `../engine`, o
mesmo mecanismo do Vectora desktop: dependência por caminho
(`file:../engine/bindings/typescript`), sem clonar nem compilar nada na
instalação. A CI reproduz esse layout e fixa a revisão compatível da
Engine; o pacote standalone e a imagem Docker embutem o binding compilado
da plataforma. Quando a Engine for publicada no Cargo/npm,
`@vectora-ai/engine` vira dependência normal de registry. Detalhes em
[integration.md](integration.md).

## Adoção da Engine e lacunas conhecidas

O Bot usa da Engine: snapshot de contratos (`engineContractSnapshot`) no
loader e no comando `engine`, `chatStream`/`fallbackChatStream` com perfis
nativos e OpenAI-compatíveis ordenados pela configuração versionada,
`assembleTurn` e usage de tokens (registrado por turno, exposto no painel
e com orçamento configurável), `EngineChatError`/`ChatErrorCode` para
retry e mensagem por categoria, eventos de conversa
(progresso/aprovação/usage/terminal) gravados no ledger, backup/restore do
ledger pela CLI (`sqliteLedgerBackupOnline`/`Verify`/`Restore`),
embeddings para busca semântica de notas (com busca local declarada quando
não configurado) e transcrição de áudio dos canais via
`transcribeEphemeral` quando há provider configurado.

Lacunas da Engine registradas (não contornadas com duplicação no Bot):

- **Identidade fora do caminho durável**: `authorizeToolDispatchWithIdentity`
  existe, mas o caminho durável de policy (`sqliteToolPolicy*`) não carrega
  o `HostIdentityContext`; o Bot mantém a checagem de identidade no host.
- **Sem transação compartilhada**: estado do host (sessões, outbox, notas)
  e ledger da Engine vivem no mesmo SQLite, mas sem transação única entre
  os dois; as operações nativas rodam em processo auxiliar e a reconciliação
  é por lease/idempotência.
- **Storage sem backend embutido**: vector/kv/queue/pubsub/graph exigem
  backend externo configurado; por isso notas usam embeddings + SQLite do
  host, não o vector store da Engine.
- **Snapshot incompleto**: `engineContractSnapshot` não cobre todos os
  contratos (ex.: transcrição, conversa, ledger); versões restantes vêm das
  funções `*ContractVersion` individuais.
- **MCP/skills sem binding TS**: catálogo de skills/MCP existe no core e no
  Services, mas sem binding TypeScript utilizável pelo Bot hoje.

## Origem e fases de recuperação

O bootstrap do Bot partiu do OpenBot porque ele já tinha a parte de bot
pronta: drivers de canal, workflows, sessões e aprovações. A parte de
aplicativo dele — desktop, mobile, marketing, marketplace, relay hospedado —
não pertence a este produto e foi removida. A parte de bot está sendo
recuperada em fases, adaptada para usar a Engine como backend:

1. **Identidade e arquitetura** — este documento e a correção da identidade
   do projeto.
2. **Runtime do host** — sessões e threads por canal, loop de ferramentas
   sobre o harness da Engine, aprovações e credenciais do operador.
3. **Telegram** (parte de #18) — primeiro canal de conversa. Ele vem
   antes do GitHub completo e do WhatsApp porque é o menor caminho ponta
   a ponta: long polling dispensa relay, webhook público, pareamento de
   sessão e dependência nova, então valida o contrato de adapter
   (identidade, sessão, aprovação no canal, entrega durável) com o
   mínimo de superfície. WhatsApp exige sessão pareada e biblioteca de
   protocolo; Slack/Discord exigem gateway e manifestos; o GitHub de
   review já funciona e pode esperar a fase própria.
4. **GitHub completo** — workflows de PR e review rico com contexto e
   comentários inline sobre o servidor de review atual.
5. **WhatsApp** — canal de conversa direto sem relay, com pareamento.
6. **Slack e Discord** (restante de #18) — ingress direto substituindo
   qualquer relay hospedado.
7. **Painel de controle** — login, configuração e monitoramento, sem chat.

### Licença e proveniência do OpenBot

O proprietário informou possuir licença comercial do OpenBot. A atribuição
foi restaurada em `NOTICE` (Synthetify Labs) e cada arquivo adaptado
carrega a origem no cabeçalho. Inventário desta entrega: `src/telegram-updates.ts`
(parser/threadKey/placement/callbacks de `telegram-updates.ts`),
`src/telegram-render.ts` (HTML de `telegram-render.ts` e chunking de
`messaging-chunks.ts`), `src/telegram-channel.ts` (subconjunto de
post/edit/remove/react, teclado de aprovação e retry 429 de
`telegram-driver.ts`, deduplicação por `update_id` de
`telegram-transport.ts`) e `src/telegram-api.ts` (cliente novo sobre fetch
nativo). Não entraram chats, connect, orchestrator, `messaging-*`,
signal-protocol, remote, api nem apps do bootstrap, e nenhuma dependência
`effect` ou `@openbot/*` foi importada. O inventário completo de
proveniência, dependências e identidade provisória está em
[provenance.md](provenance.md) e deve ser atualizado no mesmo PR de
qualquer nova incorporação. O histórico
Git preserva a importação anterior. A licença AGPL-3.0-only deste
repositório se aplica ao código próprio do Bot.

As fases estão rastreadas em #15 (runtime do host), #16 (GitHub),
#17 (WhatsApp), #18 (Telegram, Slack e Discord) e #19 (painel).
A distribuição e a operação dos dois modos são acompanhadas em #21.
A issue #2 reúne os critérios gerais.

## Runtime do host

O adapter de canal autentica o operador, usuário e thread antes de entregar
mensagens e respostas de aprovação ao host. A identidade integra a chave da
sessão. O chat local usa o usuário do sistema e a thread configurada.
O host mantém histórico e leases no SQLite do operador. A Engine valida
contratos, transições, chamadas, política e recibos de aprovação. O host
executa somente ferramentas registradas após autorização do lote inteiro.
O conteúdo apresentado para aprovação inclui os argumentos da chamada.

O arquivo SQLite é compartilhado com o ledger da Engine. As operações
SQLite nativas da Engine rodam em um processo auxiliar para evitar conflitos
entre bibliotecas SQLite carregadas no mesmo processo. Os dados passam por
stdin, sem credenciais em argumentos de processo.

Turnos interrompidos ficam em recuperação. O host nunca repete efeitos
automaticamente. O chat permite cancelar o turno após o operador verificar
os efeitos. A negativa ou expiração de uma aprovação cancela o turno.
A entrega ao canal ocorre após persistir o resultado, e depende da garantia
de entrega do adapter.

O adapter em memória serve como referência. Canais externos, migração do
review, memória, compactação, MCP, skills e painel ficam em outras fases.

Os nomes internos das ferramentas usam pontos. No protocolo OpenAI-compatible,
o adapter do host apresenta `time_now` e `note_save`, respeitando a gramática
de nomes de funções dos provedores. As chamadas voltam aos nomes internos antes
da autorização pela Engine.

Cada instância do runtime é vinculada a um operador e às credenciais de
provider configuradas para ele. O host rejeita identidades de outro operador
antes de acessar a sessão ou chamar o modelo.
