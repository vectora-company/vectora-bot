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
response=$(mktemp)
trap 'rm -f "$response"' EXIT
status=$(curl --silent --show-error --output "$response" --write-out '%{http_code}' \
  --max-time 30 --request POST --header "Authorization: Bearer $VECTORA_REVIEW_TOKEN" \
  --header 'Content-Type: application/json' --data "$payload" "${VECTORA_REVIEW_ENDPOINT%/}/v1/reviews")
if [[ $status == 200 ]]; then
  echo 'Vectora Bot review completed.'
  exit 0
fi
[[ $status == 202 ]] || { echo "Vectora Bot review failed (HTTP $status)." >&2; exit 1; }
key=$(jq -er '.key | select(test("^[a-f0-9]{64}$"))' "$response")
deadline=$((SECONDS + 600))
while (( SECONDS < deadline )); do
  sleep 5
  status=$(curl --silent --show-error --output "$response" --write-out '%{http_code}' --max-time 30 \
    --header "Authorization: Bearer $VECTORA_REVIEW_TOKEN" "${VECTORA_REVIEW_ENDPOINT%/}/v1/reviews/$key")
  [[ $status == 200 ]] || { echo "Vectora Bot status failed (HTTP $status)." >&2; exit 1; }
  state=$(jq -er '.status' "$response")
  case "$state" in
    done) echo 'Vectora Bot review completed.'; exit 0 ;;
    pending|running) ;;
    *) echo 'Vectora Bot review failed.' >&2; exit 1 ;;
  esac
done
echo 'Vectora Bot review timed out.' >&2
exit 1
