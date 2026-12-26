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

# Required parameters: fail before touching the running stack if missing.
for name in VECTORA_GITHUB_APP_ID VECTORA_GITHUB_WEBHOOK_SECRET \
  VECTORA_GITHUB_REPOSITORIES VECTORA_GITHUB_INSTALLATIONS \
  VECTORA_ENGINE_BASE_URL VECTORA_ENGINE_MODEL; do
  value="$(get_parameter "$name")"
  test -n "$value" && test "$value" != "None" || {
    echo "Set ${parameter_prefix}/${name} in SSM before deploying" >&2
    exit 1
  }
  printf '%s=%s\n' "$name" "$value" >> "$env_file"
  if [[ "$name" == "VECTORA_GITHUB_REPOSITORIES" ]]; then
    repositories="$value"
  fi
done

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
if [[ -z "$bot_domain" || "$bot_domain" == "None" ]]; then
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
  bot_domain="${public_ip//./-}.sslip.io"
fi
printf 'BOT_DOMAIN=%s\n' "$bot_domain" >> "$env_file"
printf 'VECTORA_BOT_IMAGE=%s\n' "$image_uri" >> "$env_file"
chmod 600 "$env_file"

# GitHub App private key (PEM) as a read-only mounted secret file.
pem_file="$app_dir/github-app.pem"
get_parameter "VECTORA_GITHUB_PRIVATE_KEY" > "$pem_file"
test -s "$pem_file" || {
  echo "Set ${parameter_prefix}/VECTORA_GITHUB_PRIVATE_KEY in SSM before deploying" >&2
  exit 1
}
chmod 644 "$pem_file" # readable by the non-root container user; $app_dir is 700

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
    docker compose --env-file .env -f compose.yml ps
    docker image prune -f
    echo "BOT_HOSTNAME=$bot_domain"
    exit 0
  fi
  if ((attempt == 60)); then
    docker compose --env-file .env -f compose.yml ps --all >&2
    docker compose --env-file .env -f compose.yml logs --tail=100 bot caddy >&2
    exit 1
  fi
  sleep 5
done
