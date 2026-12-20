# Configuração versionada e segredos

## Quando usar

Use ao alterar configuração, CLI `doctor`, setup, secret storage, Docker, Helm/Kubernetes ou backup/restore.

## Diretrizes

- Trate a configuração do operador como schema versionado. Inclua migração explícita e compatibilidade com configurações anteriores; preserve a mesma semântica pela UI, CLI, Docker e Kubernetes.
- Separe configuração declarativa de credenciais. Use referências de segredo ou arquivos protegidos quando suportados; não grave tokens em JSON/YAML exportado ou logs.
- Restrinja permissões de arquivos de configuração e backup; faça redação na CLI, endpoints, telemetria e suporte.
- Valide configuração na entrada e no `doctor`. Diferencie campo desconhecido, incompatibilidade de versão, segredo ausente e dependência externa indisponível.
- Não persista providers, chaves, modelos ou storage self-hosted na Company. Services é usado para login/identidade e entitlements contratados, não como proxy do runtime.
- Planeje restore e upgrade como transições verificáveis; não destrua o estado anterior antes de validar e persistir a versão migrada.

## Verificação

Inclua testes positivos e negativos de schema/migração, segredo ausente/redação e modo de execução. Rode `bun run typecheck`, testes, e os checks de config do CLI.
