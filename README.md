# Vectora Bot

Review de pull requests no GitHub, **self-hosted** e com **o modelo que você
escolher**.

O Vectora Bot é um produto simples e focado: ele recebe eventos de PR via
GitHub App (webhook) ou GitHub Action, enfileira as revisões de forma durável
em SQLite e publica o review no PR. Não é um agente genérico, não tem
interface de chat e não tenta fazer quinhentas coisas.

O diferencial é liberdade:

- **Self-hosted:** roda na sua infraestrutura, com suas credenciais. O tráfego
  vai direto do GitHub para o seu endpoint; nenhum serviço da Vectora fica no
  caminho de cada execução.
- **Seu modelo:** você aponta para o endpoint OpenAI-compatível e o modelo que
  quiser, local ou hospedado. Sem assinatura pagando por uma LLM opaca que
  você nem sabe qual é.

A lógica reutilizável de runtime de IA vive na
[Vectora Engine](https://github.com/vectora-company/engine), consumida pelo
binding TypeScript `@vectora/engine`. O Bot é o host: integração com o GitHub,
fila, publicação e configuração do operador.

## Desenvolvimento

Use Node.js 24 ou superior, Bun 1.4.5 e a toolchain Rust exigida pela Engine.
Mantenha os checkouts lado a lado:

```text
workspace/
  engine/
  vectora-bot/
```

```bash
pnpm --dir ../engine/bindings/typescript install --frozen-lockfile
pnpm --dir ../engine/bindings/typescript build
bun install --frozen-lockfile
bun run check
```

Para subir o servidor localmente, configure as variáveis de ambiente e rode
`bun run bot:serve`. A referência completa de configuração, distribuição
standalone, Docker, Kubernetes e GitHub Action está em
[docs/integration.md](docs/integration.md).

## Estrutura

- `src/cli.ts` — entrada standalone: servidor, `config-check` e `identity`.
- `src/webhook.ts` — webhook do GitHub e endpoint de review da Action.
- `src/review-queue.ts` e `src/review-store.ts` — fila durável e leases em SQLite.
- `src/github.ts` e `src/github-app.ts` — GitHub App, allowlist e publicação.
- `src/engine-review.ts` — review direto sobre o `chatStream` da Engine.
- `src/config.ts` — configuração do operador via ambiente.
- `src/services-identity.ts` — validação opcional de conta no modo hospedado.

O modo hospedado é opcional e só valida conta/assinatura no Services antes de
acessar ou publicar reviews. O padrão é self-hosted, sem conta no Services.

## Licença

AGPL-3.0-only. Veja [LICENSE](LICENSE).
