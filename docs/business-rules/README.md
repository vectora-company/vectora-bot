# Regras de negócio do Vectora Bot

Este diretório define o comportamento esperado do Vectora Bot como produto:
quem pode fazer o quê, em quais condições, com quais limites e o que deve
acontecer quando algo falha. É a referência para implementar, revisar e testar
— código que contradiz uma regra aqui ou está errado ou a regra precisa ser
alterada neste diretório, no mesmo PR.

## Como ler

- Cada regra tem identificador estável (`RN-<área>-<número>`), enunciado
  testável e estado: **implementada**, **parcial** ou **lacuna** (depende de
  backend ainda não existente; nunca fingir que funciona).
- Regra boa é verificável: dado um cenário, o resultado esperado é um só.
  Termos vagos ("rápido", "seguro") só aparecem com o critério ao lado.
- Mudança de comportamento exige atualizar a regra e o teste que a cobre;
  a rastreabilidade fica em [aceite e rastreabilidade](05-aceite-rastreabilidade.md).

## Documentos

| Documento | Conteúdo |
| --- | --- |
| [01 — Regras de negócio](01-regras-de-negocio.md) | Regras numeradas por área |
| [02 — Glossário, atores e permissões](02-glossario-atores-permissoes.md) | Termos, atores e matriz de permissão |
| [03 — Fluxos e máquinas de estado](03-fluxos-e-estados.md) | Fluxos principais e estados de turno, aprovação, review, entrega e OAuth |
| [04 — Dados, concorrência, segurança e privacidade](04-dados-concorrencia-seguranca.md) | Invariantes, concorrência de configuração, segredos e retenção |
| [05 — Aceite e rastreabilidade](05-aceite-rastreabilidade.md) | Critérios de aceite e mapa regra → teste |

## Método

As regras foram derivadas, nesta ordem: (1) fronteiras do produto em
[`docs/architecture.md`](../architecture.md) e `AGENTS.md`; (2) comportamento
real do código e dos testes (`src/bot-config.ts`, `src/host-runtime.ts`,
adapters de canal, `src/panel.ts`, `src/integrations.ts`); (3) decisões
registradas nas issues #2 e #16–#21 e nos PRs da stack do painel;
(4) práticas de engenharia de requisitos: regra numerada e testável,
invariante separada de fluxo, estado explícito, permissão por ator,
critério de aceite verificável e lacuna declarada em vez de promessa.

Quando código e regra divergem hoje, a regra marca **parcial** ou **lacuna**
e descreve o comportamento alvo; não se reescreve a regra para esconder o
buraco.
