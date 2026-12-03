# TypeScript full-stack no Vectora Bot

## Quando usar

Use em `app/`, UI React, server functions, server routes, middleware, CLI e configuração.

## Diretrizes

- Preserve os projetos TypeScript e as configurações locais existentes; o painel usa TanStack Router, Query e Zustand, enquanto o app e a CLI compartilham os serviços do produto.
- Valide inputs HTTP, configuração, variáveis de ambiente e persistência com os schemas Zod existentes antes de usar os dados. Tipos TypeScript não substituem validação em runtime.
- Separe server/client: credenciais, GitHub App, storage e operações privadas ficam no servidor, nunca no bundle ou em estado acessível ao navegador.
- Use TanStack Query para estado remoto e Zustand apenas para estado transitório de UI. Evite duas fontes de verdade para configuração ou jobs.
- Represente os estados de API e execução explicitamente; diferencie inicialização, indisponibilidade, erro parcial e sucesso.
- Preserve suporte a Node e Bun e não introduza um servidor separado de Nitro/TanStack Start.

## Verificação

Rode `pnpm typecheck`, testes Vitest da área e os checks SCons aplicáveis. Não confunda o `--passWithNoTests` com evidência de testes executados.
