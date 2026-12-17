# Integração com a Vectora Engine

## Quando usar

Use ao alterar chamadas do Bot à Engine, o binding TypeScript, providers, harness ou storage reutilizável.

## Diretrizes

- A lógica genérica de runtime pertence ao core Rust da Engine. Não crie outro loop de agente, cliente de provider ou adapter de storage em TypeScript.
- Em desenvolvimento, consuma o binding do checkout irmão `../engine/bindings/typescript`; a publicação npm não é pré-requisito para integração local.
- O Bot mantém regras de produto: autentica GitHub, aplica política do operador, monta contexto limitado, executa adapters GitHub e reconcilia efeitos.
- Trate contratos, erros e eventos do binding como APIs versionadas. Confirme a funcionalidade no código, testes e manifest atuais da Engine; não deduza paridade de nomes semelhantes.
- O host autentica usuário/aprovador, injeta credenciais, autoriza operação e fornece adapters. O harness não é sandbox e não garante exactly-once nem cancelamento de efeitos remotos.
- Se mudar um contrato usado nos dois produtos, coordene diffs e testes em Engine e Bot; preserve o fluxo de CI local e evite dependência de release npm durante desenvolvimento.

## Verificação

Rode os testes do Bot e os checks da binding TypeScript da Engine para contratos usados. Registre separadamente testes locais, serviço externo não configurado e checks remotos pendentes.
