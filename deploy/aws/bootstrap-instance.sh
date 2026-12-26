#!/usr/bin/env bash
set -euo pipefail

: "${AWS_REGION:?AWS_REGION is required}"
: "${IMAGE_URI:?IMAGE_URI is required}"
: "${GIT_SHA:?GIT_SHA is required}"

app_dir="/opt/vectora-bot"
bundle_dir="$(mktemp -d "/tmp/vectora-bot-${GIT_SHA}.XXXXXX")"
extractor_name="vectora-bot-assets-${GIT_SHA}"
cleanup() {
  docker rm "$extractor_name" >/dev/null 2>&1 || true
  rm -rf -- "$bundle_dir"
}
trap cleanup EXIT

dnf install -y docker awscli-2
systemctl enable --now docker
mkdir -p /usr/local/lib/docker/cli-plugins "$app_dir"
curl --fail --silent --show-error --location \
  https://github.com/docker/compose/releases/download/v5.8.1/docker-compose-linux-x86_64 \
  --output /usr/local/lib/docker/cli-plugins/docker-compose
echo 'cf2713394ca63900da5d00e0be12045634cea93a504e1ab2f2ae24eed7f2d359  /usr/local/lib/docker/cli-plugins/docker-compose' \
  | sha256sum --check
chmod 755 /usr/local/lib/docker/cli-plugins/docker-compose

registry="${IMAGE_URI%%/*}"
aws ecr get-login-password --region "$AWS_REGION" \
  | docker login --username AWS --password-stdin "$registry"
docker pull "$IMAGE_URI"
docker create --name "$extractor_name" "$IMAGE_URI" >/dev/null
docker cp "$extractor_name:/opt/vectora-bot/deploy-assets/." "$bundle_dir/"
for required_file in deploy-instance.sh docker-compose.aws.yml Caddyfile; do
  test -s "$bundle_dir/$required_file" || {
    echo "Deployment bundle is missing $required_file" >&2
    exit 1
  }
done
install -m 700 "$bundle_dir/deploy-instance.sh" "$app_dir/deploy-instance.sh"
AWS_REGION="$AWS_REGION" NINEROUTER_IMAGE="${NINEROUTER_IMAGE:-decolua/9router:latest}" "$app_dir/deploy-instance.sh" "$IMAGE_URI" "$bundle_dir"
