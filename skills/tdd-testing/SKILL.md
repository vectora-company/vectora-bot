# TDD e testes do Vectora Bot

## Fluxo

1. Defina os estados observáveis do Bot e os casos felizes, negativos, duplicados e de falha parcial.
2. Para um bug, comece pelo teste que reproduz a falha; para uma feature, cubra sucesso e erro. Confirme RED pelo motivo esperado.
3. Implemente o mínimo para GREEN e depois refatore sem apagar as assertions de regressão.

## Padrões

- Use Vitest e fixtures próximas ao módulo. Mocke apenas fronteiras externas e mantenha o contrato observado.
- Considere entrada malformada, autenticação/autorização, timeout, retry, concorrência, reinício e efeitos repetidos conforme o fluxo.
- Typecheck inclui o app e o projeto raiz: `pnpm typecheck`. Use `pnpm test`; se retornar sucesso por `--passWithNoTests`, confirme que os arquivos esperados foram descobertos.
- Rode `scons lint`/`scons tests` para validar o workspace completo quando o escopo atravessar a integração com Engine.
- Não declare cobertura total sem medi-la. Testes que não foram descobertos ou cuja integração não conectou não contam como validação.
