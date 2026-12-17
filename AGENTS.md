# Vectora Bot

O produto usa a base desktop e backend do OpenBot com integração à Vectora Engine. Consulte os AGENTS.md específicos de cada diretório antes de editar.

- Preserve os avisos de autoria e licença da base importada.
- A Engine Rust é a autoridade do runtime compartilhado. O binding TypeScript local é consumido de `../engine/bindings/typescript`.
- Mantenha as fronteiras entre IPC, armazenamento, credenciais e chamadas externas. Não exponha segredos ao renderer ou aos logs.
- Integrações GitHub devem validar assinatura, instalação, repositório e idempotência antes de publicar resultados.
- Preserve o histórico de migrações SQLite e teste upgrades e rollback.
- Valide alterações com os testes pertinentes, typecheck e build quando disponíveis.
- Não publique código sujeito à licença comercial sem confirmar os direitos de distribuição aplicáveis.

## Skills do projeto

Consulte as skills pertinentes antes de alterar os respectivos fluxos.

- [Integração com a Engine](skills/engine-integration/SKILL.md)
- [Eventos GitHub e idempotência](skills/github-events-idempotency/SKILL.md)
- [Configuração e segredos](skills/configuration-secrets/SKILL.md)
- [Desenvolvimento TypeScript](skills/typescript-fullstack/SKILL.md)
- [Testes](skills/tdd-testing/SKILL.md)
