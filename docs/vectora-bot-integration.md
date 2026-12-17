# Vectora Bot integration

## Standalone distribution

The review server runs on Node.js 24 or later without Electron. Build the
Engine TypeScript binding for the target platform, then run `bun run bot:package`.
The generated package is in `.openbot-build/vectora-bot`. Run `npm pack` there
to create an installable tarball, and install it with `npm install -g <tarball>`.
Start it with `vectora-bot` after setting the environment below. The package
bundles the compiled Engine binding for the build platform and architecture.
Build a separate package for each target. The Engine npm package is not
currently available from the public registry.

Build a Linux image with `docker build -f Dockerfile.bot -t vectora-bot:local .`.
Mount persistent storage at `/data`, mount the GitHub App key read-only, and
pass the environment variables below. The build compiles Rust and can require
substantial time, memory and disk space.

For Kubernetes, adapt `deploy/kubernetes/bot.yaml` to a pinned image and create
the `vectora-bot-config` and `vectora-bot-github-key` Secrets first. The latter
must contain `app.pem`. Configure TLS ingress separately. The example uses one
replica and a persistent volume for SQLite. Back up the database using SQLite
backup tooling before upgrades. Roll back by restoring the previous image and,
if a schema change requires it, the matching database backup.

Self-hosted operators supply and pay for infrastructure, inference and GitHub
credentials. Review payloads go directly to the configured inference endpoint.
Self-hosted mode is the default and requires no Services account.

To check a Vectora token, run `vectora-bot identity` with
`VECTORA_SERVICES_URL` and `VECTORA_TOKEN` set. Free accounts can validate
their identity and operate self-hosted.

For a dedicated hosted instance, set `VECTORA_BOT_MODE=hosted`,
`VECTORA_SERVICES_URL` and `VECTORA_HOSTED_ACCOUNT_TOKEN`. The instance
validates the account with Services before accessing or publishing reviews.
The current policy accepts active or trial Pro subscriptions. Services receives
only the account token and client version. This mode provisions one account per
instance. It does not provide multi-tenant routing or a separate Bot subscription.

## Standalone server

Run `bun run bot:serve` with the following environment variables.
For a local configuration check, run `vectora-bot config-check`. It validates
the settings and GitHub App private key without contacting external services.
The result explicitly reports that network connectivity has not been verified.
The GitHub App must be installed on the allowed repositories with pull requests
write permission and subscribe to pull request events. Configure its webhook
URL to point to `/webhooks/github` through a TLS reverse proxy.

| Variable | Value |
| --- | --- |
| `VECTORA_GITHUB_APP_ID` | Numeric GitHub App ID |
| `VECTORA_GITHUB_PRIVATE_KEY_PATH` | Path to the App's RSA PEM private key |
| `VECTORA_GITHUB_WEBHOOK_SECRET` | GitHub App webhook secret |
| `VECTORA_GITHUB_REPOSITORIES` | Comma-separated `owner/repo` allowlist |
| `VECTORA_GITHUB_INSTALLATIONS` | Comma-separated numeric installation IDs |
| `VECTORA_ENGINE_BASE_URL` | OpenAI-compatible inference endpoint used by Engine |
| `VECTORA_ENGINE_MODEL` | Model name configured at that endpoint |
| `VECTORA_ENGINE_API_KEY` | Optional inference API key |
| `VECTORA_BOT_DB_PATH` | SQLite file, defaults to `./data/vectora-bot.sqlite` |
| `VECTORA_WEBHOOK_HOST` | Bind address, defaults to `127.0.0.1` |
| `VECTORA_WEBHOOK_PORT` | Port, defaults to `3000` |
| `VECTORA_REVIEW_TOKEN` | Optional dedicated bearer token that enables `POST /v1/reviews` |

The server signs short-lived App JWTs, verifies installation ownership through
GitHub, and requests repository-scoped installation tokens. Only explicitly
allowed repositories and installations are accepted. Keep the private key and
webhook secret outside source control. The standalone server persists verified
deliveries in SQLite and acknowledges them with HTTP 202. A background worker
processes one review at a time per process. Expired leases are recovered after
restart, transient failures are retried with backoff, and stale revisions are
discarded. Keep the database on persistent storage. Failed jobs remain in
`vectora_bot_review_jobs` for inspection. Back up the database with SQLite's
backup facilities.

## GitHub Action

The composite action in `.github/actions/review` submits the pull request
revision to the opt-in review endpoint. Use a trusted, pinned commit when
referencing the action from another repository. Configure the endpoint with
HTTPS and store the dedicated token as an Actions secret. The installation ID
must be included in the server's allowlist, along with the repository.

```yaml
on: pull_request
jobs:
  review:
    runs-on: ubuntu-latest
    steps:
      - uses: vectora-company/vectora-bot/.github/actions/review@<full-commit-sha>
        with:
          endpoint: ${{ vars.VECTORA_BOT_URL }}
          token: ${{ secrets.VECTORA_REVIEW_TOKEN }}
          installation-id: ${{ vars.VECTORA_GITHUB_INSTALLATION_ID }}
```

The action requires `bash`, `jq`, and `curl`. Fork pull requests generally
cannot access repository secrets. Avoid running untrusted code with privileged
`pull_request_target` credentials. The endpoint authenticates one configured
token with access to the server's allowlist. It does not implement hosted
accounts, tenant entitlements, or per-user authorization. Deploy separate
instances or add a tenant-aware authorization layer for hosted use. A 202
response contains a job key. The action polls `GET /v1/reviews/{key}` with
the same bearer until the job completes or fails, with a ten-minute timeout.
Completed jobs include the GitHub comment URL in `receipt.url`.

The review boundary lives in `src/backend/vectora-bot`. It does not implement an
agent runtime. The host connects `ReviewHost.runReview` to the Vectora Engine
adapter and supplies an installation-scoped GitHub client.

## Host integration

1. Create a `SqliteReviewStore` with the host's SQLite connection. The isolated
   `vectora_bot_reviews` table stores leases and receipts. Register its creation
   with the host's schema migration policy before shipping.
2. Create `GitHubReviews` with an installation resolver. The resolver must verify
   that the installation belongs to the selected tenant and can access the
   requested repository. Supply a GitHub API client and its bot user ID. Keep
   installation tokens on the host.
3. Implement `ReviewHost.authenticate` for the deployment mode. A self-hosted
   endpoint can compare its configured bearer token with `bearerMatches`.
   Hosted mode must also verify the tenant and entitlement. Never expose an
   unauthenticated endpoint or use a desktop IPC credential for HTTP.
4. Connect `resolveTarget` and `publishOnce` to `GitHubReviews.target` and
   `GitHubReviews.publish`. Connect `runReview` to the Engine and propagate the
   abort signal. Treat PR text and diffs as untrusted input.
   `createEngineReviewer(engineOptions, model)` provides a tool-free reviewer
   using the product's `EngineAgentClient` and returns the required function.
5. Route POST requests to `handleReview` after selecting the authenticated host
   context. Apply HTTP request limits and rate limits at the host boundary.

For GitHub App events, `startWebhookServer({ host, secret, port, queue })` exposes
`POST /webhooks/github` on loopback by default. The host must be scoped to the
installation and provide the same Engine adapter and GitHub resolver described
above. Alternatively call `handleGitHubWebhook` from the existing hosted HTTP
server. Both verify GitHub's SHA-256 signature before processing supported pull
request events. A reverse proxy can provide public TLS for GitHub delivery.
Pass a `SqliteReviewQueue` and run `startReviewWorker` for durable delivery.
The standalone entry point configures both automatically. Without a queue,
the library handler waits for review completion. Stop the worker before closing
its database connection.

## Request

The version 1 JSON body contains `version`, `installationId`, `repository`,
`pullRequest`, `headSha`, and `deliveryId`. The GitHub source is fetched using
the installation client. The head is checked before execution and publication.
The request is rejected when the head has changed.

A SQLite lease prevents concurrent execution for the same installation,
repository, pull request, and commit. A marked GitHub comment is updated on
retry if publication succeeded before the local receipt was saved. A running
request returns 202. A completed request returns its saved receipt.

The standalone server implements GitHub App authentication and HTTP routing.
Installation approval and hosted entitlement remain deployment responsibilities.
