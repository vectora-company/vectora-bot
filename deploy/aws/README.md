# Deploy AWS — instância self-hosted pessoal (code review)

Mesmo padrão do server Nakama do AbilitySystem: EC2 Amazon Linux 2023 com
Docker Compose atrás do Caddy, imagem imutável tagueada pelo SHA no ECR,
GitHub Actions autenticando por OIDC (sem chave longa), deploy remoto via
SSM e segredos no SSM Parameter Store. Recursos são próprios do Bot —
role, ECR, parâmetros e uma EC2 separada da do Nakama.

O que sobe é o `serve` (webhook do GitHub + fila de reviews) atrás do
Caddy em HTTPS. O painel de controle é processo separado e **não** sobe
neste deploy.

## Passo a passo (uma vez)

1. **EC2**: crie a stack de `ec2.yaml` (região `us-east-2`, a mesma do
   AbilitySystem) informando VPC e subnet pública. Saídas: `InstanceId`,
   `PublicIp` (Elastic IP), `SslipHostname` e `BotEndpoint`. Security
   group só abre 80/443; operador entra via SSM Session Manager, sem SSH.
2. **OIDC + ECR**: crie a stack de `github-oidc.yaml` com o ARN do
   provedor OIDC que já existe na conta, o `InstanceId` do passo 1 e o
   repositório `vectora-company/vectora-bot`. Saídas: role de deploy e
   repositório ECR `vectora-bot` (tags imutáveis, scan on push).
3. **Sem domínio próprio (padrão)**: nada de DNS para criar. O webhook
   do GitHub exige HTTPS válido e IP puro não emite certificado público,
   então o hostname é derivado do Elastic IP via
   [sslip.io](https://sslip.io) — ex.: IP `203.0.113.10` vira
   `203-0-113-10.sslip.io`, que resolve para o próprio IP e permite ao
   Caddy emitir o certificado Let's Encrypt. É a saída `SslipHostname`
   da stack EC2. Se um dia quiser domínio próprio, informe `BotDomain`
   na stack EC2 (ou o parâmetro SSM `BOT_DOMAIN`), crie o registro A
   para o Elastic IP e atualize a URL do webhook no GitHub App.
4. **GitHub App** de code review, instalado nos repositórios que serão
   revisados:
   - Permissões: `pull_requests: write`, `issues: write`,
     `contents: read`, `checks: read`, `statuses: read`.
   - Eventos: `pull_request`, `issue_comment`,
     `pull_request_review_comment`, `check_run`.
   - Webhook: `https://<SslipHostname>/webhooks/github` (saída
     `BotEndpoint` da stack EC2), com segredo.
5. **SSM Parameter Store** em `/vectora-bot/production/` (lista completa
   com exemplos em [`.env.example`](.env.example)):
   - SecureString: `VECTORA_GITHUB_WEBHOOK_SECRET`,
     `VECTORA_GITHUB_PRIVATE_KEY` (PEM do App, conteúdo inteiro) e
     `VECTORA_ENGINE_API_KEY` (se o endpoint do modelo exigir).
   - String: `VECTORA_GITHUB_APP_ID`,
     `VECTORA_GITHUB_REPOSITORIES` (`owner/repo` separados por vírgula),
     `VECTORA_GITHUB_INSTALLATIONS` (IDs separados por vírgula),
     `VECTORA_ENGINE_BASE_URL`, `VECTORA_ENGINE_MODEL`.
   - Opcionais: `VECTORA_GITHUB_BOT_LOGIN`,
     `VECTORA_GITHUB_ALLOWED_ASSOCIATIONS`, `VECTORA_GITHUB_ALLOW_FORKS`,
     `VECTORA_GITHUB_MAX_REVIEWS_PER_DAY` e, para o modo hospedado,
     `VECTORA_BOT_MODE=hosted`, `VECTORA_SERVICES_URL`,
     `VECTORA_HOSTED_ACCOUNT_TOKEN` (SecureString).
6. **GitHub Environment `production`** no repo do Bot. Já salvas:
   `AWS_REGION=us-east-2` e `AWS_ECR_REPOSITORY=vectora-bot`. Faltam,
   das saídas das stacks: `AWS_DEPLOY_ROLE_ARN` e `AWS_EC2_INSTANCE_ID`.
   `BOT_DOMAIN` é opcional (só com domínio próprio).

## Deploy

Actions → **Deploy AWS (self-hosted)** → Run workflow. O workflow builda
a imagem do `Dockerfile` (compila a Engine pinada — job pesado, como a
CI), publica no ECR com a tag do SHA, manda o bootstrap por SSM e confere
`https://<hostname>/healthz` (o hostname efetivo é reportado pelo
deploy: domínio próprio ou o sslip.io derivado do IP). PR nunca deploya; o gatilho é só manual até
o primeiro deploy passar — depois dá para ligar push na `main` como no
AbilitySystem.

Na instância, `deploy-instance.sh` lê os parâmetros do SSM, escreve
`/opt/vectora-bot/.env` (600), monta a chave PEM somente leitura no
container e, só no primeiro boot, semeia `/data/vectora-bot.json` com os
repositórios da allowlist selecionados e idioma `pt-BR` — sem esse
arquivo nenhum repositório fica selecionado e o review é recusado.
Configuração existente do operador nunca é sobrescrita.

## Operação

- Estado durável: volume `bot_data` (`/data`, SQLite + config). Faça
  backup do SQLite antes de upgrades.
- Rollback: rode o workflow a partir do commit anterior; a imagem
  imutável daquele SHA é reaproveitada.
- Logs: SSM Session Manager na instância e
  `docker compose -f /opt/vectora-bot/compose.yml logs -f bot`.
