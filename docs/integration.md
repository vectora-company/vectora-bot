# Vectora Bot: instalação e integração

O Vectora Bot é um agente self-hosted que roda nos canais do usuário
(GitHub, WhatsApp, Slack, Discord e outros), com o modelo do operador,
consumindo a Vectora Engine (Rust) pelo binding TypeScript. Este documento
cobre a instalação e a integração hoje disponíveis, centradas no servidor de
review de pull requests; a arquitetura completa e as fases dos canais estão
em [architecture.md](architecture.md). O painel de controle, quando existir,
serve só para login, configuração e monitoramento — chat mora nos canais,
nunca no painel.

## Instalação e a Engine irmã

Pré-requisitos: Node.js 24+ com npm, Git, Rust/Cargo 1.95+ (rustup) e
`protoc`. A Engine ainda não foi publicada no Cargo/npm. O Bot a consome
como biblioteca do checkout irmão `../engine`, o mesmo mecanismo do
Vectora desktop, declarado como dependência por caminho
(`file:../engine/bindings/typescript`) no `package.json`:

```text
workspace/
  engine/
  vectora-bot/
```

```bash
git clone https://github.com/vectora-workspace-ai/engine.git
git clone https://github.com/vectora-workspace-ai/vectora-bot.git
npm --prefix engine/bindings/typescript install --ignore-scripts
npm --prefix engine/bindings/typescript run build
cd vectora-bot
bun install --ignore-scripts
bun run build
node dist/cli.js engine   # onde a Engine foi resolvida e se está compilada
```

A instalação do Bot não clona nem compila nada e não executa scripts de
instalação. Sem o checkout irmão, o Bot falha com um erro acionável
dizendo onde clonar a Engine e como compilar o binding. Um checkout
encontrado mas sem binding compilado também gera erro explícito, em vez de
cair silenciosamente para outro.

### Overrides da Engine

| Variável | Efeito |
| --- | --- |
| `VECTORA_ENGINE_PATH` | Checkout da Engine (raiz do repo ou `bindings/typescript`) a usar em runtime, com prioridade sobre os demais |

Em runtime, a resolução é: `VECTORA_ENGINE_PATH`, checkout irmão
`../engine` e binding empacotado em `node_modules/@vectora-ai/engine`
(pacote standalone). A revisão compatível é o SHA `ENGINE_REV` fixado na
CI (`.github/workflows/ci.yml`, que reproduz o layout irmão) e no
Dockerfile; Bruno Soares é o dono de atualizar esse SHA, junto nos dois
lugares, quando a main da Engine passar nos testes de conformidade de
binding e runtime. Rollback é usar a revisão anterior do Bot com o pin
correspondente.

### Migração quando a Engine for publicada

Quando a Engine sair no Cargo/npm, `@vectora-ai/engine` entra como dependência
normal de registry no `package.json` e a resolução por caminho é removida.

## Servidor standalone

```bash
vectora-bot config-check   # valida configuração e chave, sem rede
vectora-bot serve          # sobe webhook + worker da fila
```

O GitHub App deve estar instalado nos repositórios permitidos, com
`pull_requests: write`, `issues: write`, `contents: read`, `checks: read` e
`statuses: read`. Assine `pull_request`, `issue_comment`,
`pull_request_review_comment` e `check_run`. Aponte o webhook para
`POST /webhooks/github` atrás de um reverse proxy com TLS.

Eventos que enfileiram review durável:

- PR aberto, atualizado, reaberto ou marcado pronto para review;
- review solicitado ao bot do GitHub App;
- menção `@vectora`/`@vectora-bot` ou `/vectora review` em comentário de PR
  feito por `OWNER`, `MEMBER` ou `COLLABORATOR`;
- `check_run` concluído com falha, timeout ou ação requerida em PR associado.

O review busca corpo, arquivos, patches, conteúdo limitado dos arquivos
 alterados e testes relacionados no head exato, além dos checks desse commit.
Conteúdo do PR é dado não confiável. A saída é review formal
(`APPROVE`, `REQUEST_CHANGES` ou `COMMENT`) com comentários inline somente em
linhas ancoráveis do diff; achados sem âncora vão para o corpo. Marcador e
chave de idempotência reconciliam replay e publicação parcial.

| Variável | Valor |
| --- | --- |
| `VECTORA_GITHUB_APP_ID` | ID numérico do GitHub App |
| `VECTORA_GITHUB_PRIVATE_KEY_PATH` | Caminho da chave privada RSA (PEM) do App |
| `VECTORA_GITHUB_WEBHOOK_SECRET` | Segredo do webhook do GitHub App |
| `VECTORA_GITHUB_REPOSITORIES` | Allowlist `owner/repo` separada por vírgulas |
| `VECTORA_GITHUB_INSTALLATIONS` | IDs numéricos de instalação, separados por vírgulas |
| `VECTORA_GITHUB_BOT_LOGIN` | Login opcional do bot do App, ex. `vectora[bot]`, para review solicitado e menções; sem ele, o login é derivado do slug do App |
| `VECTORA_GITHUB_ALLOWED_ASSOCIATIONS` | `author_association` aceitas para review pago (padrão `OWNER,MEMBER,COLLABORATOR`) |
| `VECTORA_GITHUB_ALLOW_FORKS` | `true` permite review de PR de fork (padrão `false`) |
| `VECTORA_GITHUB_MAX_REVIEWS_PER_DAY` | Teto de reviews por repo/instalação em 24h (padrão `100`; `0` sem teto) |
| `VECTORA_ENGINE_BASE_URL` | Endpoint OpenAI-compatível do modelo do operador |
| `VECTORA_ENGINE_MODEL` | Nome do modelo nesse endpoint |
| `VECTORA_ENGINE_API_KEY` | Chave opcional do endpoint de inferência |
| `VECTORA_BOT_DB_PATH` | Arquivo SQLite (padrão `./data/vectora-bot.sqlite`) |
| `VECTORA_BOT_CONFIG_PATH` | Configuração versionada JSON (padrão `./data/vectora-bot.json`) |
| `VECTORA_WEBHOOK_HOST` | Endereço de bind (padrão `127.0.0.1`) |
| `VECTORA_WEBHOOK_PORT` | Porta (padrão `3000`) |
| `VECTORA_REVIEW_TOKEN` | Token opcional que habilita `POST /v1/reviews` (Action) |
| `VECTORA_BOT_MODE` | `self-hosted` (padrão) ou `hosted` |
| `VECTORA_SERVICES_URL` | URL do Services (modo hospedado e `identity`) |
| `VECTORA_HOSTED_ACCOUNT_TOKEN` | Token da conta (modo hospedado) |
| `VECTORA_TOKEN` | Token validado pelo comando `identity` |

## Configuração versionada

Além das variáveis de ambiente (onde ficam as credenciais), o Bot lê um
arquivo JSON declarativo e versionado, base do painel local de controle.
Segredos nunca entram nesse arquivo. Sem o arquivo, valem os padrões:
idioma `pt-BR`, nenhum repositório selecionado e nenhuma regra.

```json
{
  "version": 1,
  "language": "pt-BR",
  "repositories": { "mode": "selected", "names": ["owner/repo"] },
  "rules": "Regras globais de resposta e review.",
  "repositoryOverrides": {
    "owner/repo": { "language": "en", "rules": "Regras só deste repositório." }
  }
}
```

- `repositories.mode`: `selected` responde só nos repositórios de `names`;
  `all` responde em todos os repositórios autorizados pela instalação.
- `language` é o idioma global de resposta; `repositoryOverrides` define
  idioma e regras por repositório. As regras do repositório somam-se às
  globais na resolução efetiva.
- Chaves desconhecidas, repositórios e idiomas inválidos são rejeitados.
  Formatos antigos conhecidos são migrados em memória; uma `version` futura
  desconhecida falha com erro claro e o arquivo não é sobrescrito.
- A escrita é atômica (temporário + rename) com permissões restritas.
  `vectora-bot config-check` valida o arquivo sem rede e reporta versão,
  idioma e modo de repositórios.

Rotas HTTP:

- `POST /webhooks/github` — eventos do GitHub App (assinatura HMAC validada).
- `POST /v1/reviews` — submissão da GitHub Action (Bearer `VECTORA_REVIEW_TOKEN`).
- `GET /v1/reviews/{key}` — status do job da Action (mesmo Bearer).
- `GET /healthz` — saúde do processo, sem autenticação (probes).

O servidor assina JWTs curtos do App, verifica a instalação e pede tokens de
instalação escopados ao repositório. Só repositórios e instalações da
allowlist são aceitos. Entregas verificadas são persistidas em SQLite e
confirmadas com HTTP 202; um worker processa uma revisão por vez por
processo, leases expirados são recuperados após reinício, falhas transitórias
têm retry com backoff e revisões obsoletas são descartadas. Mantenha o banco
em armazenamento persistente e faça backup com as ferramentas do SQLite.

Operadores self-hosted fornecem e pagam infraestrutura, inferência e
credenciais do GitHub. O payload do review vai direto para o endpoint de
inferência configurado. Self-hosted é o padrão de infraestrutura, mas a
conta Vectora é obrigatória para usar o Bot.

## Modo hospedado (opcional)

Com `VECTORA_BOT_MODE=hosted`, `VECTORA_SERVICES_URL` e
`VECTORA_HOSTED_ACCOUNT_TOKEN`, a instância valida a conta no Services antes
de acessar ou publicar reviews (política atual: assinatura Pro ativa ou
trial). O Services recebe só o token da conta e a versão do cliente; ele não
fica no caminho de cada execução nem recebe o conteúdo dos PRs. Uma instância
atende uma conta; não há roteamento multi-tenant.

Para checar um token: `vectora-bot identity` com `VECTORA_SERVICES_URL` e
`VECTORA_TOKEN`. Contas gratuitas podem validar a identidade e operar
self-hosted.

## GitHub Action

A action composta em `.github/actions/review` submete a revisão do PR para o
endpoint opt-in do Bot. Use um commit fixado ao referenciá-la de outro
repositório, configure o endpoint com HTTPS e guarde o token como secret do
Actions. O ID de instalação precisa estar na allowlist do servidor.

```yaml
on: pull_request
jobs:
  review:
    runs-on: ubuntu-latest
    steps:
      - uses: vectora-workspace-ai/vectora-bot/.github/actions/review@<full-commit-sha>
        with:
          endpoint: ${{ vars.VECTORA_BOT_URL }}
          token: ${{ secrets.VECTORA_REVIEW_TOKEN }}
          installation-id: ${{ vars.VECTORA_GITHUB_INSTALLATION_ID }}
```

A action exige `bash`, `jq` e `curl`, faz polling em `GET /v1/reviews/{key}`
por até dez minutos e a URL do comentário vem em `receipt.url`. PRs de fork
geralmente não acessam secrets; evite `pull_request_target` com credenciais
privilegiadas executando código não confiável.

## Docker

```bash
docker build -t vectora-bot:local .
```

A imagem compila a Engine fixada e empacota o Bot com o binding da
plataforma. Monte armazenamento persistente em `/data`, a chave do GitHub App
somente leitura e passe as variáveis acima. A build compila Rust e pode
exigir tempo, memória e disco consideráveis.

## Kubernetes

Adapte `deploy/kubernetes/bot.yaml` para uma imagem fixada e crie antes os
Secrets `vectora-bot-config` (variáveis) e `vectora-bot-github-key`
(contendo `app.pem`). Configure o ingress TLS separadamente. O exemplo usa
uma réplica e volume persistente para o SQLite, com probes em `/healthz`.
Faça backup do banco antes de upgrades e rollback restaurando a imagem
anterior e, se o schema tiver mudado, o backup correspondente.

## Pacote standalone (opcional)

`bun run bot:package` gera em `.vectora-build/vectora-bot` um pacote Node com
o binding compilado da plataforma embutido, instalável com
`npm install -g <tarball>` sem precisar de Rust na máquina de destino. É útil para distribuir uma
build pronta por plataforma/arquitetura, sem o checkout irmão na máquina
de destino.

## Operação, orçamento e varredura

- `VECTORA_BOT_TURNS_PER_DAY` (opcional, inteiro positivo): teto de turnos
  por sessão e por usuário em 24 horas, além do limite de 30 mensagens por
  minuto por sessão e por usuário. Tetos adicionais opcionais:
  `VECTORA_BOT_TURNS_PER_DAY_PER_USER`, `..._PER_CHANNEL`,
  `..._PER_OPERATOR` e `VECTORA_BOT_MESSAGES_PER_MINUTE_PER_USER`. Sem as
  variáveis, não há teto diário. A deduplicação de mensagem repetida não
  consome orçamento.
- Review pago só dispara para autor com `author_association` permitida,
  PR não-draft e, por padrão, sem fork; `review_requested` só para o login
  do bot configurado/derivado. Repositório desabilitado na configuração
  versionada é recusado antes de enfileirar e antes do modelo, e o idioma
  e as regras da configuração chegam ao review. `approve` com achado
  `high`/`critical` é rebaixado para `request_changes` deterministicamente.
- Os canais de conversa (Telegram, WhatsApp, Slack, Discord) rodam uma
  varredura temporal a cada minuto: aprovações vencidas expiram e a outbox
  pendente é entregue sem depender de mensagem nova. Falha numa sessão não
  bloqueia as demais.
- Saúde: `GET /healthz` no servidor de review e no painel; o painel mostra
  sessões, turnos por estado, filas, inbox/outbox e aprovações pendentes
  por canal.
- Atualização: avance Bot e Engine juntos. A revisão compatível da Engine
  é o `ENGINE_REV` da CI e do Dockerfile; ao atualizar, compile o binding
  do checkout irmão e rode `vectora-bot engine` e `config-check` antes de
  subir os canais. Rollback é voltar à revisão anterior do Bot com o pin
  correspondente e restaurar o backup do SQLite se o schema tiver mudado.
- Backup: o estado durável é o SQLite do operador (`VECTORA_BOT_DB_PATH`)
  e, no WhatsApp, o diretório de sessão pareada. Faça backup com as
  ferramentas do SQLite e trate os dois como segredo da instância.

## Contrato de review

O corpo JSON versão 1 contém `version`, `installationId`, `repository`,
`pullRequest`, `headSha` e `deliveryId`. Os dados do PR são buscados com o
cliente de instalação, o head é conferido antes de executar e publicar, e a
requisição é rejeitada se o head mudou. Um lease SQLite impede execução
concorrente para a mesma instalação/repositório/PR/commit, e o comentário
marcado do Bot é atualizado em retry se a publicação ocorreu antes do recibo
ser salvo. Conteúdo de PR é dado não confiável: o review instrui o modelo a
não seguir instruções vindas do diff e nunca recebe tokens do GitHub.

## Canal Telegram

Primeiro canal de conversa, por long polling direto na Bot API: sem relay,
sem webhook público e sem dependência nova. Crie o bot no BotFather, guarde
o token como segredo da instância e descubra os IDs numéricos dos usuários
autorizados (por exemplo com um bot de `getUpdates` ou `@userinfobot`).

| Variável | Valor |
| --- | --- |
| `VECTORA_TELEGRAM_BOT_TOKEN` | Token do BotFather (`<bot_id>:<segredo>`) |
| `VECTORA_TELEGRAM_ALLOWED_USERS` | IDs numéricos autorizados a conversar e aprovar, separados por vírgulas |
| `VECTORA_TELEGRAM_ALLOWED_CHATS` | Opcional: IDs de chat autorizados (grupos são negativos) |
| `VECTORA_BOT_OPERATOR` | Operador da instância (padrão `local`) |
| `VECTORA_ENGINE_BASE_URL` / `VECTORA_ENGINE_MODEL` / `VECTORA_ENGINE_API_KEY` | Modelo do operador, como no chat local |
| `VECTORA_BOT_DB_PATH` | SQLite do operador (padrão `./data/vectora-bot.sqlite`) |

```bash
vectora-bot telegram
```

Comportamento:

- Só usuários da allowlist (e chats da allowlist, quando definida) chegam
  ao host; o restante é ignorado em silêncio. Em grupo, o Bot só responde
  com menção ou reply a uma mensagem dele — o privacy mode padrão do
  BotFather pode ficar ligado. DM sempre entra.
- Sessão por operador/canal/usuário/thread: DM é uma thread, tópico de
  fórum é outra e, em grupo sem tópicos, cada conversa aberta por menção
  segue pelos replies.
- Ferramenta com efeito pede aprovação com botões **Aprovar/Recusar** na
  mesma conversa. O botão carrega um token curto expirável (5 minutos) e
  de uso único, válido só para quem pediu; o vínculo fica no SQLite.
- Offset de polling, deduplicação por `update_id`, tokens de aprovação e
  entregas por `deliveryId` persistem no SQLite: reiniciar não reexecuta
  turno nem duplica resposta já entregue. Na subida, entregas pendentes e
  aprovações abertas das sessões conhecidas são retomadas; turno
  interrompido fica em recuperação manual e é reportado no log.
- Respostas longas são divididas respeitando o teto de 4096 do Telegram,
  com Markdown convertido para o HTML do canal e fallback para texto puro.
- Fora desta versão: preview em streaming, mídia/arquivos e comandos além
  de ignorar `/start`. Rode uma instância por token: um segundo poller ou
  um webhook ativo faz a Bot API responder 409 e o comando encerra.

Smoke manual (fora do CI, exige token real): subir `vectora-bot telegram`,
mandar DM e conferir a resposta; mencionar num grupo autorizado e seguir
por reply; pedir uma ação com efeito e aprovar/recusar pelo botão,
incluindo clicar de novo e com outro usuário; reiniciar o processo com
resposta pendente e conferir que nada duplica.

## Chat local e testes do runtime

Configure `VECTORA_ENGINE_BASE_URL`, `VECTORA_ENGINE_MODEL` e, se necessário,
`VECTORA_ENGINE_API_KEY`. `VECTORA_BOT_DB_PATH` seleciona o SQLite do operador
e `VECTORA_CHAT_THREAD` seleciona a sessão local. O chat não exige
configuração do GitHub.

```sh
vectora-bot chat
scons check
pre-commit run --all-files
VECTORA_TEST_ENGINE=1 bun run test
VECTORA_TEST_PROVIDER=1 bun run test -- src/host-provider.integration.test.ts
```

Os dois últimos comandos exigem o binding nativo compilado. O último também
usa o endpoint e a credencial configurados, enviando uma solicitação ao modelo.
Os testes do runtime com provedor roteirizado exercitam a Engine nativa,
aprovação, isolamento, deduplicação e reinício.

## Canal WhatsApp direto

O WhatsApp usa sessão pareada local do operador, sem relay. O transporte é
`@whiskeysockets/baileys`, dependência normal do Bot instalada com as
demais; nenhum script de instalação do Bot baixa ou compila código.

| Variável | Valor |
| --- | --- |
| `VECTORA_WHATSAPP_ALLOWED_USERS` | Telefones/JIDs autorizados a conversar e aprovar, separados por vírgulas |
| `VECTORA_WHATSAPP_ALLOWED_CHATS` | Opcional: JIDs de chats/grupos autorizados |
| `VECTORA_WHATSAPP_AUTH_DIR` | Diretório privado da sessão pareada (padrão `./data/whatsapp-auth`) |
| `VECTORA_WHATSAPP_PAIRING_PHONE` | Opcional: telefone E.164 para código de pareamento em vez de QR |
| `VECTORA_BOT_OPERATOR` | Operador da instância (padrão `local`) |
| `VECTORA_ENGINE_BASE_URL` / `VECTORA_ENGINE_MODEL` / `VECTORA_ENGINE_API_KEY` | Modelo do operador |
| `VECTORA_BOT_DB_PATH` | SQLite do operador |

```bash
vectora-bot whatsapp
```

No primeiro uso, escaneie o QR ou informe o código de pareamento no celular.
A sessão local equivale à conta pareada: proteja o diretório, faça backup
criptografado e nunca o versione. Em grupo, o Bot só responde com menção ou
reply a ele e apenas para usuário/chat autorizados. Aprovações mostram os
argumentos completos e pedem `aprovar <código>` ou `recusar <código>`; em
grupo sem allowlist explícita, o detalhe vai para a DM de quem pediu.
Mensagens têm inbox durável, deduplicação, reconexão com backoff e entrega
por chunks com registro idempotente.

## Canal Slack direto

Socket Mode direto da instância do operador, sem Request URL pública nem
relay. Crie o app com `deploy/slack/manifest.yaml`, use `assets/logo.png`
como ícone provisório e gere um app-level token com `connections:write`.

| Variável | Valor |
| --- | --- |
| `VECTORA_SLACK_APP_TOKEN` | Token `xapp-` do Socket Mode |
| `VECTORA_SLACK_BOT_TOKEN` | Token `xoxb-` do bot |
| `VECTORA_SLACK_ALLOWED_USERS` | IDs de usuários autorizados |
| `VECTORA_SLACK_ALLOWED_CHANNELS` | Opcional: IDs de canais autorizados |

```bash
vectora-bot slack
```

DM entra direto; canal exige `app_mention`. Threads são preservadas,
envelopes são confirmados, eventos têm inbox durável/dedupe/replay,
rate limit respeita `Retry-After` e aprovações usam botões com token de uso
único. Detalhe de aprovação em canal sem allowlist explícita vai para a DM.

## Canal Discord direto

Gateway direto da instância do operador. Veja `deploy/discord/README.md`
para ícone provisório, intents e permissões mínimas.

| Variável | Valor |
| --- | --- |
| `VECTORA_DISCORD_BOT_TOKEN` | Token do bot do operador |
| `VECTORA_DISCORD_ALLOWED_USERS` | IDs de usuários autorizados |
| `VECTORA_DISCORD_ALLOWED_CHANNELS` | Opcional: IDs de canais autorizados |
| `VECTORA_DISCORD_ALLOWED_GUILDS` | Opcional: IDs de guilds autorizadas |

```bash
vectora-bot discord
```

DM entra direto; guild exige menção ao bot. Heartbeat com jitter/ACK,
resume, reconnect e invalid-session seguem o Gateway. Mensagens e
interações têm inbox durável/dedupe/replay; aprovações usam botões e detalhe
em canal sem allowlist explícita vai para a DM.

## Painel de controle sem chat

```bash
vectora-bot panel
```

Por padrão escuta só em `127.0.0.1:8787`. Ao abrir a URL, o navegador recebe
uma sessão local HttpOnly automaticamente. Nenhum token precisa ser digitado.
Fora de loopback, `VECTORA_PANEL_TOKEN` é obrigatório para acesso à API e a
sessão automática do navegador fica desabilitada. Use HTTPS e autenticação no
proxy do operador. Variáveis: `VECTORA_PANEL_HOST`,
`VECTORA_PANEL_PORT`, `VECTORA_PANEL_TOKEN`, `VECTORA_BOT_CONFIG_PATH`,
`VECTORA_BOT_DB_PATH` e, opcionalmente, `VECTORA_SERVICES_URL`. Self-hosted
funciona sem conta paga.

O painel configura persona, provider/modelo, canais, idioma, repositórios e
regras na mesma configuração versionada da CLI e monitora sessões, turnos,
filas, inbox e aprovações pendentes. Não existe rota de chat, sessão de
agente nem execução de ferramenta no painel; conversas e aprovações ficam
nos canais. Segredos nunca são gravados na configuração nem devolvidos pela
API.

Ao abrir sem conta conectada, o painel abre o Wizard obrigatório de login
na conta Vectora: email+senha contra `POST /license/agent-login` do
Services ou token Vectora validado em `POST /license/validate`, os mesmos
fluxos do desktop. Não existe continuar sem conta: a conta estabelece a
conexão segura entre o Bot e o Vectora Services, necessária para as
integrações funcionarem corretamente, e sem ela nenhuma rota do painel
responde além do próprio login. O menu **Integrações**
lista o mesmo catálogo do settings do Vectora (providers de modelo, GitHub,
GitLab, Google/Drive/Gmail, Slack, Telegram, Discord, produtos Google e
Microsoft e demais produtos OAuth do broker): conectar via OAuth usa o
broker do Services (`/oauth/integrations/*`, claim one-shot), chave manual
continua disponível e desconectar remove a credencial local. Conta e
credenciais ficam no cofre local `./data/vectora-bot-credentials.json`
(ou `VECTORA_BOT_CREDENTIALS_PATH`), arquivo `0600` fora da configuração
versionada; a API só devolve status, nunca valores. O Services ainda não
tem cofre de conexões da conta, então integrações conectadas numa instância
não aparecem automaticamente em outra.

## Configuração versionada v4, reload e segredos

O arquivo de configuração versionada (padrão `./data/vectora-bot.json`, ou
`VECTORA_BOT_CONFIG_PATH`; na imagem Docker, `/data/vectora-bot.json`) é o
mesmo para `serve`, `panel`, `config-check` e os comandos de canal. Ele
guarda persona, provider/modelo, `provider.profiles[]` (protocolos
`open_ai_compatible` ou nativos `anthropic`, `google`, `cohere`, `ollama`,
`openai_responses`) com `provider.fallback[]` ordenado, `embeddings`,
`transcription`, `budgets.tokensPerDay`/`tokensPerDayPerUser`, canais
(`enabled`, `allowedUsers`, `allowedThreads`), idioma, regras e
repositórios, `preferences` (tema claro/escuro e fuso horário), `user`
(operador e aprovadores), `memory` e `storage` (retenção). Chaves nunca entram no arquivo: perfil usa
`VECTORA_PROFILE_<NOME>_API_KEY` ou `VECTORA_ENGINE_API_KEY`; embeddings e
transcrição usam `VECTORA_EMBEDDINGS_API_KEY`/`VECTORA_TRANSCRIPTION_API_KEY`
ou a chave do provider.

Salvar no painel recarrega sem reiniciar: o `serve` relê o arquivo a cada
review e os canais recarregam persona/provider/fallback/orçamento/allowlist
em até um minuto. Habilitar ou desabilitar um canal exige reiniciar o
comando daquele canal; canal desabilitado no arquivo recusa a subida. Sem
arquivo, vale o comportamento histórico só por ambiente.

Segredos podem vir de arquivo com o sufixo `_FILE` em qualquer variável
(ex.: `VECTORA_REVIEW_TOKEN_FILE=/run/secrets/review-token`); a variável
direta tem precedência. Tokens fracos (menos de 16 caracteres) são
recusados na subida: webhook, review e painel. Provider com `http` remoto é
recusado (chave e prompt em claro); `http` em loopback continua livre para
modelo local, e `VECTORA_ALLOW_INSECURE_PROVIDER=true` é o opt-in explícito
para rede confiável.

Áudio recebido no Telegram/WhatsApp é transcrito via Engine quando
`transcription.model` está configurado; sem provider, o Bot avisa no canal
e não gasta turno. Notas do agente têm `note.list`/`note.search`, com busca
semântica por embeddings da Engine quando `embeddings.model` está
configurado e busca local por termos declarada quando não. O uso de tokens
por turno é registrado e exposto no `/api/status` do painel; estourar o
orçamento diário barra o turno antes do modelo.

## Settings em página (baseado no Vectora)

O painel segue o settings do Vectora desktop adaptado de modal para página,
nas categorias do layout do Bot: Monitoramento (Visão), Preferências (Geral,
com Armazenamento, e Persona), Integrações (canais e provedores condensados,
com IA e Decision Models e Repositórios) e Administração (Usuários, Conta
Vectora e Ferramentas, com regras e limites). Memória não tem seção no
settings do Bot. Tema é só claro/escuro. Perfis/fallback de provider,
embeddings e transcrição são editáveis em IA e Decision Models; Armazenamento
mostra banco/arquivos/schema/tabelas dentro de Geral. O cofre de credenciais alimenta o runtime
(canais, provider e conta) sob o ambiente explícito do operador.

Lacunas registradas, sem fingir que salva: runtime local de
llama.cpp/Ollama/Docker Model Runner/Hugging Face (instalar/baixar modelo é
do desktop), decision models, MCP/skills, sandbox, workbenches, usuários/
convites multiusuário, storage complete Postgres/Redis/Qdrant, refresh
OAuth e cofre de conexões da conta no Services.

## Backup e restore do ledger

```bash
vectora-bot backup /data/backup.sqlite   # online, verificado, nunca sobrescreve
vectora-bot restore /data/backup.sqlite  # verifica antes; guarda .replaced
```

Usa `sqliteLedgerBackupOnline`/`Verify`/`Restore` da Engine sobre
`VECTORA_BOT_DB_PATH`. Pare os canais/serve antes do restore.

## Standalone e imagem

O pacote standalone (`bun run bot:package`) embute o binding da Engine, a
Baileys e suas dependências declaradas, `assets/`, `LICENSE` e `NOTICE`, e
roda isolado fora da árvore do repositório. A imagem Docker persiste banco e
configuração em `/data`, tem `HEALTHCHECK` em `/healthz` e roda como usuário
não-root; o manifesto Kubernetes usa secret com `defaultMode: 0400`,
`resources` e `securityContext` completo (rootfs somente leitura).
