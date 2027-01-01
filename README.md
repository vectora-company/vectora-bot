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
[Vectora Engine](https://github.com/vectora-workspace-ai/engine) (Rust), consumida
pelo binding TypeScript `@vectora-ai/engine`, feito para o Bot. O Bot é o host:
adapters de canal, sessões, execução de ferramentas, filas, publicação e
configuração do operador. A arquitetura e as fases de recuperação da parte de
bot estão em [docs/architecture.md](docs/architecture.md). As regras de
negócio, permissões, fluxos e critérios de aceite estão em
[docs/business-rules](docs/business-rules/README.md).

## Instalação

Pré-requisitos: Node.js 24+, Bun 1.4+, Git, Rust/Cargo 1.95+ (via
[rustup](https://rustup.rs)) e `protoc` para compilar o binding da Engine.
A Engine ainda não foi publicada no Cargo/npm, então o Bot a consome como
biblioteca do checkout irmão `../engine`, o mesmo mecanismo do Vectora
desktop. Mantenha os dois repositórios lado a lado:

```text
workspace/
  engine/
  vectora-bot/
```

```bash
git clone https://github.com/vectora-workspace-ai/engine.git
git clone https://github.com/vectora-workspace-ai/vectora-bot.git
# Engine na revisão compatível fixada (ENGINE_REV da CI e do Dockerfile):
git -C engine checkout "$(grep -oE 'ENGINE_REV: [0-9a-f]{40}' vectora-bot/.github/workflows/ci.yml | cut -d' ' -f2)"

# compilar o binding da Engine uma vez
npm --prefix engine/bindings/typescript install --ignore-scripts
npm --prefix engine/bindings/typescript run build

cd vectora-bot
python -m pip install scons
scons install
scons build
node dist/cli.js engine   # mostra onde a Engine foi resolvida
```

A dependência é declarada por caminho (`file:../engine/bindings/typescript`)
no `package.json`. A instalação do Bot não clona nem compila nada: sem o
checkout irmão, o Bot falha com um erro dizendo onde clonar a Engine e como
compilar o binding, ou você aponta `VECTORA_ENGINE_PATH` para um checkout
existente. A revisão compatível da Engine é fixada na CI e no Dockerfile;
Bruno Soares é o dono de atualizar esse SHA quando a main da Engine passar
nos testes de conformidade. Pacotes standalone e a imagem Docker embutem o
binding compilado e não exigem o irmão na máquina de destino.

Quando a Engine for publicada no Cargo/npm, `@vectora-ai/engine` vira uma
dependência normal de registry.

## Estado atual

Funcionais: review de PR no GitHub (review solicitado, checks falhando,
menções autorizadas, contexto de arquivos/testes/checks, review formal com
comentários inline e política de gasto por autor/fork/draft/teto diário),
canais Telegram, WhatsApp, Slack e Discord com allowlist, aprovações e
inbox durável, chat local e painel de controle sem chat. Persona, provider/modelo, perfis com fallback
ordenado, embeddings, transcrição de áudio, orçamento de tokens e canais
vivem na configuração versionada e são recarregados sem reiniciar (exceto
habilitar/desabilitar canal). Arquitetura e lacunas conhecidas em
[docs/architecture.md](docs/architecture.md).

## Uso

Configure as variáveis de ambiente (GitHub App, allowlist e o seu modelo) e
suba o servidor:

```bash
vectora-bot config-check   # valida a configuração sem rede
vectora-bot serve          # webhook + fila de reviews (padrão sem comando)
vectora-bot chat           # chat local com sessões e aprovações
vectora-bot telegram       # canal Telegram (long polling, allowlist)
vectora-bot whatsapp       # canal WhatsApp direto (sessão pareada local)
vectora-bot slack          # canal Slack (Socket Mode direto)
vectora-bot discord        # canal Discord (Gateway direto)
vectora-bot panel          # painel de controle local (sem chat)
vectora-bot identity       # valida token Vectora contra o Services
vectora-bot engine         # checkout, snapshot de contratos e binding
vectora-bot backup <path>  # backup online verificado do ledger SQLite
vectora-bot restore <path> # restaura o ledger a partir de backup verificado
```

A referência completa — variáveis, rotas HTTP, GitHub Action, Docker,
Kubernetes, overrides da Engine e modo hospedado opcional — está em
[docs/integration.md](docs/integration.md).

## Desenvolvimento

Mantenha os checkouts lado a lado; o Bot usa o binding do checkout irmão
`../engine` em desenvolvimento e em produção a partir do código-fonte:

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
scons           # mostra as tarefas disponíveis
scons install   # instala dependências pelo bun.lock
scons build     # compila o CLI em dist/
scons dev       # inicia o painel local de configuração pelo código-fonte
scons dev --command=chat  # inicia o chat local
scons dev --command=serve # inicia o servidor GitHub após configurar o ambiente
scons check     # lint, tipos e testes
scons package   # gera o pacote independente
```

O painel local não exige credenciais do GitHub para abrir. Abra a URL exibida
no terminal para criar a sessão local automaticamente. `scons start` inicia `serve` por padrão e
exige a configuração do GitHub e do provedor descrita em `docs/integration.md`.
Para o chat, configure também o modelo e a URL do provedor.

O painel usa Paraglide com o projeto Inlang em `project.inlang/` e as
traduções em `messages/{pt,en,es}.json`. O seletor do painel guarda o idioma
em cookie. Execute `bun run i18n` para regenerar os arquivos locais após
alterar mensagens. Build, testes e `scons dev` também executam a compilação.

## Estrutura

- `src/cli.ts` — comandos: `serve`, `chat`, `telegram`, `whatsapp`, `slack`,
  `discord`, `panel`, `config-check`, `identity`, `engine`, `backup`,
  `restore`, `--help`, `--version`.
- `src/webhook.ts` — rotas HTTP: `POST /webhooks/github`, `POST /v1/reviews`,
  `GET /v1/reviews/{key}`, `GET /healthz`.
- `src/review-queue.ts` e `src/review-store.ts` — fila durável e leases em SQLite.
- `src/github.ts` e `src/github-app.ts` — GitHub App, allowlist e publicação.
- `src/engine-review.ts` — review direto sobre o `chatStream` da Engine.
- `src/engine-path.ts` e `src/engine-loader.ts` — resolução e carregamento do
  binding da Engine (override, checkout irmão `../engine`, binding empacotado).
- `src/config.ts` — configuração do operador via ambiente.
- `src/services-identity.ts` — validação opcional de conta no modo hospedado.

O modo hospedado é opcional e só valida conta/assinatura no Services antes de
acessar ou publicar reviews. O padrão é self-hosted, com conta Vectora obrigatória: sem login no
Wizard (email/senha ou token) o painel não abre, porque a conta estabelece
a conexão segura com o Vectora Services para as integrações funcionarem.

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

A revisão compatível da Engine é o SHA `ENGINE_REV` fixado na CI
(`.github/workflows/ci.yml`) e no Dockerfile, atualizado junto nos dois
lugares. Bruno Soares é o responsável por substituí-lo quando a Engine
estiver na main e os testes de conformidade dos bindings e do runtime
passarem. Para rollback, use a revisão anterior do Bot com o pin
correspondente. O contrato de chat permanece na versão 1 enquanto a versão
inicial está em desenvolvimento.

## Identidade visual

A logo e o banner acima são provisórios e vieram do repositório `documentation`; veja [assets/README.md](assets/README.md). A documentação pública fica em <https://docs.vectora.company/pt/vectora-bot/>.
