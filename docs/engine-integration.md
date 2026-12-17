# Integração com a Vectora Engine

O Bot carrega o binding N-API de `../engine/bindings/typescript` pelo pacote `@vectora/engine`. O link local é resolvido durante `bun install`. A compilação do binding é necessária antes de iniciar o aplicativo.

```bash
pnpm --dir ../engine/bindings/typescript install --frozen-lockfile
pnpm --dir ../engine/bindings/typescript build
bun install --frozen-lockfile
bun run dev
```

A integração de agente usa o catálogo de modelos e as configurações de endpoint e chave do provider. Os eventos de chat são convertidos para o protocolo de sessões do Bot. As ferramentas continuam sujeitas às aprovações do host.

O endpoint deve oferecer a API de chat compatível configurada no provider. Não inclua chaves em arquivos versionados. O addon nativo precisa ser recompilado para cada plataforma e arquitetura de distribuição.

A integração GitHub tem uma fronteira própria em `src/backend/vectora-bot`. Consulte a documentação desse módulo para os requisitos de autorização e publicação.
