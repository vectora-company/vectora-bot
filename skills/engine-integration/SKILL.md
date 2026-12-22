# Integração com a Vectora Engine

## Quando usar

Use ao alterar chamadas do Bot à Engine, o binding TypeScript, a resolução
do checkout irmão da Engine ou da revisão fixada na CI/Dockerfile.

## Diretrizes

- A lógica genérica de runtime pertence ao core Rust da Engine. Não crie outro
  loop de agente, cliente de provider ou adapter de storage em TypeScript.
- A Engine ainda não foi publicada no Cargo/npm. O Bot a consome como
  biblioteca do checkout irmão `../engine` (dependência por caminho
  `file:../engine/bindings/typescript`), o mesmo mecanismo do Vectora
  desktop, com `VECTORA_ENGINE_PATH` como override e o binding empacotado
  no pacote standalone. Nada é clonado nem compilado na instalação. A
  revisão compatível é o `ENGINE_REV` da CI e do Dockerfile, atualizado
  junto nos dois lugares pelo dono registrado, Bruno Soares.
- O Bot usa uma fatia estrutural do binding (`EngineBinding` em
  `src/engine-loader.ts`); a compatibilidade com o binding real é afirmada em
  `src/engine-binding.contract.ts` no typecheck contra as fontes do checkout
  irmão. Se o contrato mudar, ajuste os dois lados de forma coordenada.
- O Bot mantém as regras de produto: autentica o GitHub, aplica a allowlist e
  a política do operador, monta contexto limitado, publica o resultado e
  reconcilia efeitos. Tokens do GitHub nunca vão para a Engine/modelo.
- Conteúdo de PR é dado não confiável; o review é sem ferramentas e o modelo
  é instruído a não seguir instruções do diff.
- Quando a Engine for publicada, substitua a dependência por caminho e a
  resolução por dependência de registry.

## Verificação

Rode `bun run check`. Sem o binding compilado, os testes usam um fake
injetado; declare separadamente o que não rodou contra o binding nativo.
