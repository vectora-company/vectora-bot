# Vectora Bot

<p align="center"><img src="assets/banner.svg" alt="Vectora Bot — agente self-hosted nos seus canais, com o seu modelo" width="100%"></p>

<p align="center"><strong>Agente de IA self-hosted para GitHub, WhatsApp, Slack, Discord e Telegram.</strong><br>Seu modelo, suas credenciais, sua infraestrutura — sem LLM opaco e sem relay de terceiros.</p>

Um agente **self-hosted**, com **o modelo que você escolher**, que roda nos
canais onde você já está: GitHub, WhatsApp, Slack, Discord e outros.

O Vectora Bot não é um aplicativo. Ele é o host do agente: recebe eventos e
mensagens nos canais, mantém sessões por canal, executa ferramentas com
aprovação e responde onde a conversa aconteceu. Review de pull requests no
GitHub é um dos usos — hoje o mais maduro —, não o limite do produto. O site
do Bot é só um painel de controle para login, configuração da IA e dos canais
e monitoramento de uso; não há chat nem agente rodando dentro do painel. A
conversa mora nos canais, nunca no painel.

O diferencial é liberdade:

- **Self-hosted:** roda na sua infraestrutura, com suas credenciais. O tráfego
  vai direto dos canais para o seu endpoint; nenhum serviço da Vectora fica no
  caminho de cada execução.
- **Seu modelo:** você aponta para o endpoint OpenAI-compatível e o modelo que
  quiser, local ou hospedado. Sem assinatura pagando por uma LLM opaca que
  você nem sabe qual é.
- **Seu comportamento:** persona, memória, ferramentas e aprovações são
  configurados pelo operador, na instância dele.

A lógica reutilizável de runtime de IA vive na
[Vectora Engine](https://github.com/vectora-company/engine) (Rust), consumida
pelo binding TypeScript `@vectora/engine`, feito para o Bot. O Bot é o host:
adapters de canal, sessões, execução de ferramentas, filas, publicação e
configuração do operador. A arquitetura e as fases de recuperação da parte de
bot estão em [docs/architecture.md](docs/architecture.md).

## Instalação

Pré-requisitos: Node.js 24+, Git e a toolchain Rust 1.95+ (via
[rustup](https://rustup.rs)). A Engine ainda não foi publicada no Cargo/npm,
então, temporariamente, o `postinstall` do Bot clona a revisão fixada da
Engine (ver [engine.json](engine.json)) para o diretório de dados do usuário
e compila o binding nativo lá:

- Linux: `$XDG_DATA_HOME/vectora-bot/engine` (`~/.local/share/...`)
- macOS: `~/Library/Application Support/vectora-bot/engine`
- Windows: `%LOCALAPPDATA%\vectora-bot\engine`

Instale o Bot globalmente a partir do Git (enquanto o pacote não está no npm):

```bash
npm install -g git+https://github.com/vectora-company/vectora-bot.git
vectora-bot --help
```

O clone da Engine usa as suas credenciais Git, o que também funciona enquanto
o repositório da Engine for privado. Se a instalação usar `--ignore-scripts`,
ou se algum pré-requisito faltar, rode depois:

```bash
vectora-bot setup-engine   # clona/atualiza e compila a Engine fixada
vectora-bot engine         # mostra onde a Engine foi resolvida
```

A revisão e a versão do contrato são mantidas em `engine.json`. O instalador
recusa checkouts alterados ou com origem diferente e o runtime verifica a
preparação antes de usá-la. Pacotes standalone priorizam o binding incluído.

Quando a Engine for publicada no Cargo/npm, `@vectora/engine` vira uma
dependência normal de registry e o postinstall deixa de existir.

## Estado atual

O servidor de review de PR no GitHub e o canal Telegram (long polling com
allowlist e aprovação por botões) são as partes funcionais hoje. Os demais
canais e o runtime completo do host estão sendo recuperados em fases
(runtime do host, Telegram, GitHub completo, WhatsApp, Slack/Discord e
painel de controle), conforme [docs/architecture.md](docs/architecture.md).

## Uso

Configure as variáveis de ambiente (GitHub App, allowlist e o seu modelo) e
suba o servidor:

```bash
vectora-bot config-check   # valida a configuração sem rede
vectora-bot serve          # webhook + fila de reviews (padrão sem comando)
vectora-bot telegram       # canal Telegram (long polling, allowlist)
```

A referência completa — variáveis, rotas HTTP, GitHub Action, Docker,
Kubernetes, overrides da Engine e modo hospedado opcional — está em
[docs/integration.md](docs/integration.md).

## Desenvolvimento

Mantenha os checkouts lado a lado; em desenvolvimento o Bot usa o binding do
checkout irmão `../engine` (o postinstall é pulado em checkout de código):

```text
workspace/
  engine/
  vectora-bot/
```

```bash
# compilar o binding da Engine uma vez (exige Rust 1.95+)
npm --prefix ../engine/bindings/typescript install --ignore-scripts
npm --prefix ../engine/bindings/typescript run build

bun install --ignore-scripts
bun run check   # typecheck contra a Engine e testes
bun run dev     # servidor a partir do código-fonte
```

## Estrutura

- `src/cli.ts` — comandos: `serve`, `config-check`, `identity`, `engine`,
  `setup-engine`, `chat`, `--help`, `--version`.
- `src/webhook.ts` — rotas HTTP: `POST /webhooks/github`, `POST /v1/reviews`,
  `GET /v1/reviews/{key}`, `GET /healthz`.
- `src/review-queue.ts` e `src/review-store.ts` — fila durável e leases em SQLite.
- `src/github.ts` e `src/github-app.ts` — GitHub App, allowlist e publicação.
- `src/engine-review.ts` — review direto sobre o `chatStream` da Engine.
- `src/engine-path.ts` e `src/engine-loader.ts` — resolução e carregamento do
  binding da Engine (override, checkout irmão, Engine do postinstall).
- `src/config.ts` — configuração do operador via ambiente.
- `src/services-identity.ts` — validação opcional de conta no modo hospedado.
- `scripts/postinstall.mjs` — prepara a Engine na instalação global.
- `engine.json` — revisão fixada da Engine consumida pelo Bot.

O modo hospedado é opcional e só valida conta/assinatura no Services antes de
acessar ou publicar reviews. O padrão é self-hosted, sem conta no Services.

## Licença

AGPL-3.0-only. Veja [LICENSE](LICENSE). Partes adaptadas do OpenBot
(Synthetify Labs) sob autorização comercial informada pelo proprietário
estão atribuídas e inventariadas em [NOTICE](NOTICE).


## Chat local e operação

Configure `VECTORA_ENGINE_BASE_URL`, `VECTORA_ENGINE_MODEL` e, quando necessário,
`VECTORA_ENGINE_API_KEY`. Execute `vectora-bot chat`. O chat local usa o usuário
do sistema como aprovador. Hosts de canais devem configurar `approvalUsers`
explicitamente para permitir efeitos. O padrão nega aprovação.

O runtime persiste mensagens pendentes e respostas em SQLite. Adaptadores devem
usar o identificador de entrega fornecido a `send` para deduplicar reenvios.
A entrega é pelo menos uma vez. A prévia de texto é opcional e a resposta final
sempre passa pela outbox. O histórico guarda até 100 mensagens e 1 MB, removendo
turnos completos. O limite padrão é de 30 mensagens por minuto por sessão.
A persona pode ser definida em `HostOptions.persona`.

## Revisão da Engine

O SHA em `engine.json` fixa o código executado. A referência temporária indicada
em `pinPolicy` mantém o objeto disponível durante a revisão do contrato. Bruno
Soares é responsável por substituí-lo quando a Engine estiver na main e os testes
de conformidade dos bindings e do runtime passarem. Para rollback, reinstale a
revisão anterior do Bot com o pin correspondente. O contrato de chat permanece
na versão 1 enquanto a versão inicial está em desenvolvimento.

## Identidade visual

A logo e o banner acima são provisórios e vieram do repositório `documentation`; veja [assets/README.md](assets/README.md). A documentação pública fica em <https://docs.vectora.company/pt/vectora-bot/>.
