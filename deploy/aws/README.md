# Deploy AWS — instância self-hosted pessoal (code review)

Mesmo padrão do server Nakama do AbilitySystem: EC2 Amazon Linux 2023 com
Docker Compose atrás do Caddy, imagem imutável tagueada pelo SHA no ECR,
GitHub Actions autenticando por OIDC (sem chave longa), deploy remoto via
SSM e segredos no SSM Parameter Store. Recursos são próprios do Bot —
role, ECR, parâmetros e uma EC2 separada da do Nakama.

O que sobe é o `serve` (webhook do GitHub + fila de reviews) atrás do
Caddy em HTTPS, junto do 9Router (proxy de modelo + dashboard) na mesma
EC2 — ver seção própria abaixo. O painel de controle é processo separado
e **não** sobe neste deploy.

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
     `VECTORA_ENGINE_MODEL` (modelo/combo do 9Router).
     `VECTORA_ENGINE_BASE_URL` é opcional: sem ele, o Bot usa o 9Router
     interno (`http://9router:20128/v1`).
   - 9Router (SecureString, gerados pelo primeiro deploy se ausentes):
     `NINEROUTER_INITIAL_PASSWORD`, `NINEROUTER_JWT_SECRET`,
     `NINEROUTER_API_KEY_SECRET`, `NINEROUTER_MACHINE_ID_SALT`.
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
- Logs: seção "Logs" abaixo (Bot, 9Router e Caddy, com rotação).

## 9Router e Engine na mesma EC2

A mesma instância roda três peças via Compose, atualizadas juntas a cada
execução do workflow (pull + restart, volumes preservados):

- **Bot** (`serve`): imagem imutável do ECR.
- **Engine**: não é serviço separado — é o binding Rust embutido na
  imagem do Bot, pinado por `ENGINE_REV` no `Dockerfile`. Atualizar a
  Engine = atualizar `ENGINE_REV` (Dockerfile + `ci.yml`) e rodar o
  workflow, que rebuilda a imagem; ou passar o input `engine_rev` no
  dispatch para um build avulso com outra revisão.
- **9Router** (`decolua/9router`, proxy OpenAI-compatível): serviço
  próprio com volume `ninerouter_data` (`/app/data`), porta publicada só
  em loopback. O Bot aponta por padrão para
  `http://9router:20128/v1` (rede interna; `VECTORA_ENGINE_BASE_URL` no
  SSM sobrescreve). A tag da imagem é o input `ninerouter_tag` do
  workflow (padrão `latest`); cada deploy faz pull dela.

### Dashboard do 9Router

URL (instância atual): **https://9router.3-22-245-54.sslip.io**

Hostname próprio derivado do Elastic IP via sslip.io, porque o dashboard
(Next.js) não suporta base path — `/9router/*` quebraria os assets. O
Caddy termina o HTTPS e a proteção é a senha do próprio 9Router.

Senha inicial: parâmetro SSM
`/vectora-bot/production/NINEROUTER_INITIAL_PASSWORD` (SecureString). Se
não existir, o primeiro deploy gera uma senha forte e tenta gravá-la de
volta no SSM (a role da instância precisa de `ssm:PutParameter`, já no
`ec2.yaml` — stack criada antes disso precisa de update, senão a senha
fica só em `/opt/vectora-bot/.env.9router` na instância, legível via SSM
Session Manager). Nunca é o padrão público `123456` da imagem. O mesmo
vale para `NINEROUTER_JWT_SECRET`, `NINEROUTER_API_KEY_SECRET` e
`NINEROUTER_MACHINE_ID_SALT`: gerados uma vez e estáveis — trocar depois
invalida sessões e API keys.

### Ligar o Bot no 9Router (passo do operador)

A API key do 9Router **não nasce sozinha** no deploy: ela é criada no
dashboard. Fluxo:

1. Rode o workflow (sobe Bot + 9Router mesmo sem key/modelo/GitHub App —
   valores ausentes viram placeholder com aviso no log do deploy, para a
   stack gerar logs em vez de nem subir).
2. Abra o dashboard, entre com a senha do SSM, conecte um provider e
   crie uma API key; anote o nome do modelo/combo que vai usar.
3. Salve no SSM: `VECTORA_ENGINE_API_KEY` (SecureString, a key criada) e
   `VECTORA_ENGINE_MODEL` (o modelo/combo). `VECTORA_ENGINE_BASE_URL`
   não precisa: o padrão já é o 9Router interno.
4. Rode o workflow de novo. O Bot passa a chamar o 9Router com a key.

### Logs

A ideia desta instância é rodar mesmo incompleta, para corrigir pelos
logs. Rotação no Compose: `json-file`, 10 MB × 5 arquivos por serviço.

```bash
# via SSM Session Manager na instância
cd /opt/vectora-bot
docker compose --env-file .env -f compose.yml ps
docker compose --env-file .env -f compose.yml logs -f bot
docker compose --env-file .env -f compose.yml logs -f 9router
docker compose --env-file .env -f compose.yml logs --tail=200 bot 9router caddy
```

O deploy também despeja os últimos logs no workflow quando o healthcheck
do Bot não passa, e avisa (sem falhar) se o 9Router não responder.
