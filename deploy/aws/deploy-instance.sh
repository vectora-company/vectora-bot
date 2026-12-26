#!/usr/bin/env bash
set -euo pipefail

image_uri="${1:?usage: deploy-instance.sh IMAGE_URI DEPLOYMENT_ASSETS_DIR}"
assets_dir="${2:?usage: deploy-instance.sh IMAGE_URI DEPLOYMENT_ASSETS_DIR}"
app_dir="/opt/vectora-bot"
parameter_prefix="/vectora-bot/production"
aws_region="${AWS_REGION:?AWS_REGION is required}"
registry="${image_uri%%/*}"

aws ecr get-login-password --region "$aws_region" \
  | docker login --username AWS --password-stdin "$registry"

get_parameter() {
  aws ssm get-parameter --name "${parameter_prefix}/$1" --with-decryption \
    --query 'Parameter.Value' --output text --region "$aws_region"
}

get_optional_parameter() {
  get_parameter "$1" 2>/dev/null || true
}

umask 077
mkdir -p "$app_dir"
chmod 700 "$app_dir"
env_file="$app_dir/.env"
: > "$env_file"

# Bot parameters. The stack must come up even before the GitHub App and
# the 9Router API key/model exist, so the operator can read logs and fix
# configuration in place: missing values get loud placeholders (reviews
# will fail and say why in the logs) instead of aborting the deploy.
# Set the real parameters in SSM and rerun the workflow to replace them.
placeholder() {
  echo "WARNING: ${parameter_prefix}/$1 is not set in SSM; using a placeholder so the bot boots for logs. Reviews will not work until it is set." >&2
}
repositories=""
for name in VECTORA_GITHUB_APP_ID VECTORA_GITHUB_WEBHOOK_SECRET \
  VECTORA_GITHUB_REPOSITORIES VECTORA_GITHUB_INSTALLATIONS \
  VECTORA_ENGINE_MODEL; do
  value="$(get_optional_parameter "$name")"
  if [[ -z "$value" || "$value" == "None" ]]; then
    placeholder "$name"
    case "$name" in
      VECTORA_GITHUB_APP_ID) value="1" ;;
      VECTORA_GITHUB_WEBHOOK_SECRET) value="$(openssl rand -hex 32)" ;;
      VECTORA_GITHUB_REPOSITORIES) value="vectora-company/vectora-bot" ;;
      VECTORA_GITHUB_INSTALLATIONS) value="1" ;;
      VECTORA_ENGINE_MODEL) value="configurar-no-9router" ;;
    esac
  fi
  printf '%s=%s\n' "$name" "$value" >> "$env_file"
  if [[ "$name" == "VECTORA_GITHUB_REPOSITORIES" ]]; then
    repositories="$value"
  fi
done
# VECTORA_ENGINE_BASE_URL defaults to the internal 9Router in Compose;
# only write it when the operator overrides it in SSM.
engine_base_url="$(get_optional_parameter VECTORA_ENGINE_BASE_URL)"
if [[ -n "$engine_base_url" && "$engine_base_url" != "None" ]]; then
  printf 'VECTORA_ENGINE_BASE_URL=%s\n' "$engine_base_url" >> "$env_file"
fi

# Optional parameters are only written when present.
for name in VECTORA_GITHUB_BOT_LOGIN VECTORA_ENGINE_API_KEY \
  VECTORA_GITHUB_ALLOWED_ASSOCIATIONS VECTORA_GITHUB_ALLOW_FORKS \
  VECTORA_GITHUB_MAX_REVIEWS_PER_DAY VECTORA_BOT_MODE \
  VECTORA_SERVICES_URL VECTORA_HOSTED_ACCOUNT_TOKEN; do
  value="$(get_optional_parameter "$name")"
  if [[ -n "$value" && "$value" != "None" ]]; then
    printf '%s=%s\n' "$name" "$value" >> "$env_file"
  fi
done

# BOT_DOMAIN is optional. Without a custom domain, derive a hostname from
# the public IPv4 (the Elastic IP) via sslip.io so Caddy can still get a
# public Let's Encrypt certificate: GitHub webhooks require valid HTTPS
# and a bare IP cannot get a public certificate.
bot_domain="$(get_optional_parameter BOT_DOMAIN)"
ninerouter_domain="$(get_optional_parameter NINEROUTER_DOMAIN)"
if [[ -z "$bot_domain" || "$bot_domain" == "None" || -z "$ninerouter_domain" || "$ninerouter_domain" == "None" ]]; then
  imds_token="$(curl --fail --silent --max-time 5 -X PUT \
    -H 'X-aws-ec2-metadata-token-ttl-seconds: 60' \
    http://169.254.169.254/latest/api/token)"
  public_ip="$(curl --fail --silent --max-time 5 \
    -H "X-aws-ec2-metadata-token: $imds_token" \
    http://169.254.169.254/latest/meta-data/public-ipv4)"
  [[ "$public_ip" =~ ^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$ ]] || {
    echo "Could not determine public IPv4 from instance metadata: $public_ip" >&2
    exit 1
  }
  if [[ -z "$bot_domain" || "$bot_domain" == "None" ]]; then
    bot_domain="${public_ip//./-}.sslip.io"
  fi
  if [[ -z "$ninerouter_domain" || "$ninerouter_domain" == "None" ]]; then
    # sslip.io wildcard: 9router.<ip-dashed>.sslip.io resolves to the IP.
    ninerouter_domain="9router.${public_ip//./-}.sslip.io"
  fi
fi
printf 'BOT_DOMAIN=%s\n' "$bot_domain" >> "$env_file"
printf 'NINEROUTER_DOMAIN=%s\n' "$ninerouter_domain" >> "$env_file"
printf 'NINEROUTER_IMAGE=%s\n' "${NINEROUTER_IMAGE:-decolua/9router:latest}" >> "$env_file"
printf 'VECTORA_BOT_IMAGE=%s\n' "$image_uri" >> "$env_file"
chmod 600 "$env_file"

# GitHub App private key (PEM) as a read-only mounted secret file.
pem_file="$app_dir/github-app.pem"
if ! get_parameter "VECTORA_GITHUB_PRIVATE_KEY" > "$pem_file" 2>/dev/null || [[ ! -s "$pem_file" ]]; then
  placeholder "VECTORA_GITHUB_PRIVATE_KEY"
  printf '%s\n' "-----BEGIN RSA PRIVATE KEY-----" "placeholder-set-real-key-in-ssm" "-----END RSA PRIVATE KEY-----" > "$pem_file"
fi
chmod 644 "$pem_file" # readable by the non-root container user; $app_dir is 700

# 9Router secrets. INITIAL_PASSWORD seeds the dashboard login (the image
# default is the publicly known 123456, never acceptable here);
# JWT_SECRET/API_KEY_SECRET/MACHINE_ID_SALT sign sessions and API keys and
# must stay stable or logins/keys break. Source of truth is SSM
# (/vectora-bot/production/NINEROUTER_*): when a parameter is missing we
# generate a strong value, try to write it back to SSM as SecureString
# (needs ssm:PutParameter on the instance role, in ec2.yaml) and always
# persist it in .env.9router (600) so restarts keep the same secrets even
# if the write-back is not permitted yet.
ninerouter_env_file="$app_dir/.env.9router"
previous_ninerouter_env=""
if [[ -f "$ninerouter_env_file" ]]; then
  previous_ninerouter_env="$(cat "$ninerouter_env_file")"
fi
: > "$ninerouter_env_file"
for name in NINEROUTER_INITIAL_PASSWORD NINEROUTER_JWT_SECRET \
  NINEROUTER_API_KEY_SECRET NINEROUTER_MACHINE_ID_SALT; do
  value="$(get_optional_parameter "$name")"
  if [[ -z "$value" || "$value" == "None" ]]; then
    value="$(printf '%s\n' "$previous_ninerouter_env" | sed -n "s/^${name#NINEROUTER_}=//p" | tail -n 1)"
  fi
  if [[ -z "$value" ]]; then
    value="$(openssl rand -hex 24)"
    if aws ssm put-parameter --name "${parameter_prefix}/${name}" \
        --type SecureString --value "$value" --region "$aws_region" >/dev/null 2>&1; then
      echo "Generated ${parameter_prefix}/${name} in SSM (SecureString). Read it there; it is never printed in deploy logs."
    else
      echo "WARNING: could not write ${parameter_prefix}/${name} to SSM (instance role may predate ssm:PutParameter). Generated value persisted only in $ninerouter_env_file on the instance; read it via SSM Session Manager." >&2
    fi
  fi
  printf '%s=%s\n' "${name#NINEROUTER_}" "$value" >> "$ninerouter_env_file"
done
chmod 600 "$ninerouter_env_file"

test -s "$assets_dir/docker-compose.aws.yml" || { echo "Deployment Compose file is missing or empty" >&2; exit 1; }
test -s "$assets_dir/Caddyfile" || { echo "Deployment Caddyfile is missing or empty" >&2; exit 1; }

install_config_file() {
  local source="$1"
  local destination="$2"
  if [[ -L "$destination" || ( -d "$destination" && ! -L "$destination" ) ]]; then
    rm -rf -- "$destination"
  fi
  if [[ -f "$destination" ]]; then
    cat "$source" > "$destination"
    chmod 644 "$destination"
  else
    install -m 644 "$source" "$destination"
  fi
}

install_config_file "$assets_dir/docker-compose.aws.yml" "$app_dir/compose.yml"
install_config_file "$assets_dir/Caddyfile" "$app_dir/Caddyfile"
cd "$app_dir"
# Every workflow run refreshes the whole stack: bot image (immutable,
# Engine binding embedded), 9Router (tag from the workflow input,
# default latest) and Caddy. Named volumes keep bot and 9Router data.
docker compose --env-file .env -f compose.yml pull

# Seed the versioned config only on first boot: without it no repository is
# selected and every review is refused. Existing operator config is kept.
if ! docker compose --env-file .env -f compose.yml run --rm --no-deps \
  --entrypoint sh bot -c 'test -f /data/vectora-bot.json'; then
  names_json="$(printf '%s' "$repositories" | tr ',' '\n' \
    | sed 's/^ *//; s/ *$//' | grep -v '^$' \
    | sed 's/.*/"&"/' | paste -sd, -)"
  seed="{\"version\":1,\"language\":\"pt-BR\",\"repositories\":{\"mode\":\"selected\",\"names\":[${names_json}]},\"rules\":\"\",\"repositoryOverrides\":{}}"
  printf '%s\n' "$seed" | docker compose --env-file .env -f compose.yml run --rm --no-deps \
    --entrypoint sh bot -c 'cat > /data/vectora-bot.json && chmod 600 /data/vectora-bot.json'
fi

docker compose --env-file .env -f compose.yml up -d --remove-orphans
for attempt in $(seq 1 60); do
  if curl --fail --silent --max-time 5 http://127.0.0.1:3000/healthz >/dev/null; then
    if curl --fail --silent --max-time 5 http://127.0.0.1:20128/ >/dev/null; then
      echo "9Router dashboard answering on loopback :20128"
    else
      echo "WARNING: bot is healthy but 9Router did not answer on loopback :20128 yet; check: docker compose -f /opt/vectora-bot/compose.yml logs 9router" >&2
      docker compose --env-file .env -f compose.yml logs --tail=50 9router >&2 || true
    fi
    docker compose --env-file .env -f compose.yml ps
    docker image prune -f
    echo "BOT_HOSTNAME=$bot_domain"
    echo "NINEROUTER_HOSTNAME=$ninerouter_domain"
    exit 0
  fi
  if ((attempt == 60)); then
    docker compose --env-file .env -f compose.yml ps --all >&2
    docker compose --env-file .env -f compose.yml logs --tail=100 bot 9router caddy >&2
    exit 1
  fi
  sleep 5
done
