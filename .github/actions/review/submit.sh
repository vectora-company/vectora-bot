#!/usr/bin/env bash
set -euo pipefail

[[ ${GITHUB_EVENT_NAME:-} == pull_request ]] || { echo 'A pull_request event is required.' >&2; exit 1; }
[[ -n ${VECTORA_REVIEW_TOKEN:-} && ${VECTORA_INSTALLATION_ID:-} =~ ^[1-9][0-9]*$ ]] || { echo 'Review credentials are required.' >&2; exit 1; }
[[ ${VECTORA_REVIEW_ENDPOINT:-} =~ ^https://[^/[:space:]]+(/[^[:space:]]*)?$ || ${VECTORA_REVIEW_ENDPOINT:-} =~ ^http://(localhost|127\.0\.0\.1)(:[0-9]+)?/?$ ]] || { echo 'A HTTPS endpoint is required.' >&2; exit 1; }
[[ -f ${GITHUB_EVENT_PATH:-} && ${GITHUB_RUN_ID:-} =~ ^[0-9]+$ && ${GITHUB_RUN_ATTEMPT:-} =~ ^[0-9]+$ ]] || { echo 'GitHub event context is required.' >&2; exit 1; }

payload=$(jq -ce --arg installation "$VECTORA_INSTALLATION_ID" --arg delivery "${GITHUB_RUN_ID}-${GITHUB_RUN_ATTEMPT}" '
  select(.pull_request.number > 0 and (.pull_request.head.sha | test("^[a-f0-9]{40}$"))) |
  {version: 1, installationId: ($installation | tonumber), repository: .repository.full_name,
   pullRequest: .pull_request.number, headSha: .pull_request.head.sha, deliveryId: $delivery}
' "$GITHUB_EVENT_PATH")
status=$(curl --silent --show-error --output /dev/null --write-out '%{http_code}' \
  --max-time 600 --request POST --header "Authorization: Bearer $VECTORA_REVIEW_TOKEN" \
  --header 'Content-Type: application/json' --data "$payload" "${VECTORA_REVIEW_ENDPOINT%/}/v1/reviews")
[[ $status == 200 || $status == 202 ]] || { echo "Vectora Bot review failed (HTTP $status)." >&2; exit 1; }
echo "Vectora Bot review accepted (HTTP $status)."
