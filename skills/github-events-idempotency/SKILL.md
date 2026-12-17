# Eventos GitHub, segurança e idempotência

## Quando usar

Use em GitHub App, endpoints de webhook/review-action, permissões de instalação, jobs e publicação de comentários/reviews.

## Diretrizes

- Trate todos os requests externos como não confiáveis. Autentique a credencial do endpoint e valide assinatura quando o contrato do provedor incluir assinatura; valide instalação, repositório, evento e entrega antes de agendar efeitos.
- Use o menor escopo de instalação/token necessário. Verifique que o repositório e a instalação recebidos correspondem ao recurso que será alterado.
- Torne o processamento idempotente por instalação, repositório, entidade, commit e/ou delivery conforme o contrato. Webhook repetido não deve duplicar review ou comentário.
- Persista a chave de idempotência e as transições de job de modo que restart e concorrência não repitam efeitos sem reconciliação.
- Separe erro de GitHub, Engine, provider e Services; não reporte job concluído se uma etapa falhou ou ficou incerta.
- Redija tokens, headers de autenticação, conteúdo privado de diff e dados sensíveis de logs, diagnósticos e telemetria.
- Mantenha a mesma configuração declarativa e política no modo hosted e self-hosted, sem elevar permissão com base em dados do cliente.

## Verificação

Cubra assinatura/autenticação inválida, instalação errada, delivery duplicado, payload malformado, falha durante efeito externo e retry/restart. Rode typecheck e os testes de webhook/job correspondentes.
