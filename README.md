# Vectora Bot

Workspace de agentes e automação GitHub do Vectora. A interface desktop e a base do backend vêm do OpenBot, incorporado com autorização comercial. O runtime da Vectora Engine é consumido pelo binding nativo TypeScript.

## Desenvolvimento

Use Node.js 22.13 ou superior, Bun 1.4.2, pnpm 11.5.0 e a toolchain Rust exigida pela Engine. Mantenha os checkouts lado a lado:

```text
workspace/
  engine/
  vectora-bot/
```

```bash
pnpm --dir ../engine/bindings/typescript install --frozen-lockfile
pnpm --dir ../engine/bindings/typescript build
bun install --frozen-lockfile
bun run dev
```

A compilação da Engine inclui dependências Rust grandes e pode demorar. Para alterar o runtime, recompile o binding antes de reiniciar o Bot. O link local acompanha o checkout irmão.

## Arquitetura

- `src/renderer` e `packages/ui` contêm a interface herdada do OpenBot.
- `src/main` e `src/preload` hospedam a aplicação desktop e a ponte IPC.
- `src/backend` contém armazenamento, sessões e adaptadores de agentes.
- `src/backend/vectora-bot` concentra a integração com GitHub.
- A Engine fornece o contrato nativo de chat em `@vectora/engine`.

Consulte [a integração da Engine](docs/engine-integration.md) e [a integração GitHub](docs/vectora-bot-integration.md) para configuração e limites operacionais.

## Origem e licenças

A base OpenBot foi importada do commit `df9a74ceb5d6406c7e9c68ffc6322723620f728a`. Os avisos e a licença upstream permanecem em `NOTICE` e `LICENSE`. A licença anterior do Vectora Bot está em `licenses/vectora-bot/LICENSE`. A documentação original está em [docs/upstream/openbot-README.md](docs/upstream/openbot-README.md). Os termos comerciais aplicáveis devem ser mantidos com a documentação contratual da distribuição.
