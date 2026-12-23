# 05 — Aceite e rastreabilidade

## Critérios de aceite gerais

Uma mudança só está pronta quando:

1. A regra afetada existe neste diretório, com estado atualizado.
2. Há teste automatizado cobrindo o cenário da regra, incluindo o caminho
   de falha quando a regra fala de falha.
3. `bun run check` passa; packaging é validado quando a mudança toca
   distribuição.
4. Nenhuma tela anuncia capacidade marcada como lacuna.
5. Segredo não aparece em log, erro, fixture ou documentação.
6. Smoke real com conta/token do operador é registrado quando a regra
   depende de serviço externo; sem smoke, não se declara pronto para uso.

## Rastreabilidade regra → cobertura atual

| Regras | Cobertura principal |
| --- | --- |
| RN-PROD, RN-ACESSO | `host-runtime.test.ts`, testes de canal, `panel.test.ts` |
| RN-CANAL | `inbox.test.ts`, `telegram-*.test.ts`, `whatsapp-channel.test.ts`, `slack-discord.test.ts` |
| RN-TURNO | `host-runtime.test.ts`, `engine-review.test.ts` |
| RN-GITHUB | `webhook.test.ts`, `github-app.test.ts`, `github-rich.test.ts`, `review-queue.test.ts` |
| RN-LIMITE | `host-runtime.test.ts`, `usage` via painel e orçamento |
| RN-CONFIG | `bot-config.test.ts`, `operator-config.test.ts`, `panel-ui.test.ts` |
| RN-INTEG | `integrations.test.ts`, `services-identity.test.ts` |
| RN-DADO | `inbox.test.ts`, backup/restore do ledger, memórias do painel |
| RN-OBS | painel de uso/saúde; indicadores com fonte e validade são lacuna |

## Lacunas que bloqueiam declarar pronto

- RN-CONFIG-03: revisão de conteúdo e conflito de salvamento concorrente.
- RN-INTEG-02: vínculo de identidade no job OAuth.
- RN-INTEG-05: cofre de conexões da conta no Services.
- RN-OBS-02: fonte, timestamp e validade por indicador de saúde.
- Detalhe de turno: exige API paginada autorizada antes de existir na tela.
- Smoke real de canais e OAuth depende de tokens e contas do operador.

## Como evoluir este documento

Regra nova entra com número novo, nunca reutilizando número aposentado.
Regra que muda de comportamento mantém o número e registra a mudança no PR.
Regra removida é marcada como aposentada com motivo, não apagada em silêncio,
para a rastreabilidade antiga continuar fazendo sentido.
