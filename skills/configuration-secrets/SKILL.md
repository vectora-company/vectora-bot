# Configuração e segredos

## Quando usar

Use ao alterar configuração do operador, comandos da CLI (`config-check`,
`identity`, `engine`, `setup-engine`), Docker, Kubernetes ou backup/restore.

## Diretrizes

- A configuração do operador é por variáveis de ambiente, validada em
  `src/config.ts` com a mesma semântica em CLI, Docker e Kubernetes. Campo
  novo entra no schema, na tabela de `docs/integration.md` e em teste.
- Separe configuração declarativa de credenciais. Chave do GitHub App, segredo
  de webhook, token de review e chave do modelo ficam na instância do
  operador, fora do controle de versão, e nunca aparecem em logs, erros ou
  exemplos.
- `config-check` valida sem rede e reporta o estado da Engine resolvida;
  diferencie configuração inválida, segredo ausente, Engine não preparada e
  dependência externa indisponível nas mensagens.
- Não persista providers, chaves, modelos ou storage self-hosted na Company.
  Services é usado para identidade e entitlements contratados, não como proxy
  do runtime nem do conteúdo dos PRs.
- Backup/restore do SQLite são operações verificáveis: backup com as
  ferramentas do SQLite, restore testado antes de upgrade.

## Verificação

Inclua testes positivos e negativos de schema, allowlist e modo de execução.
Rode `bun run check` e o `config-check` com ambiente de exemplo.
