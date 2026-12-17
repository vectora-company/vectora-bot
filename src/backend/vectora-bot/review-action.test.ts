import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

describe("review action", () => {
  it("submits the PR revision and rejects unsafe event and endpoint settings", () => {
    if (process.platform === "win32") return;
    const dir = mkdtempSync(join(tmpdir(), "vectora-action-"));
    try {
      const event = join(dir, "event.json");
      const capture = join(dir, "curl-args");
      const curl = join(dir, "curl");
      writeFileSync(event, JSON.stringify({ repository: { full_name: "owner/repo" },
        pull_request: { number: 3, head: { sha: "a".repeat(40) } } }));
      writeFileSync(curl, '#!/usr/bin/env bash\nprintf "%s\\n" "$@" > "$CAPTURE"\nprintf 200\n');
      chmodSync(curl, 0o755);
      const script = fileURLToPath(new URL("../../../.github/actions/review/submit.sh", import.meta.url));
      const env = { ...process.env, PATH: `${dir}:${process.env.PATH}`, CAPTURE: capture,
        GITHUB_EVENT_NAME: "pull_request", GITHUB_EVENT_PATH: event, GITHUB_RUN_ID: "123", GITHUB_RUN_ATTEMPT: "1",
        VECTORA_REVIEW_ENDPOINT: "https://bot.example", VECTORA_REVIEW_TOKEN: "secret", VECTORA_INSTALLATION_ID: "7" };
      const run = (overrides: NodeJS.ProcessEnv = {}) => spawnSync("bash", [script], { env: { ...env, ...overrides }, encoding: "utf8" });
      expect(run().status).toBe(0);
      const args = readFileSync(capture, "utf8").split("\n");
      expect(args).toContain("https://bot.example/v1/reviews");
      const body = JSON.parse(args[args.indexOf("--data") + 1] ?? "null");
      expect(body).toEqual({ version: 1, installationId: 7, repository: "owner/repo", pullRequest: 3,
        headSha: "a".repeat(40), deliveryId: "123-1" });
      expect(run({ GITHUB_EVENT_NAME: "pull_request_target" }).status).not.toBe(0);
      expect(run({ VECTORA_REVIEW_ENDPOINT: "http://public.example" }).status).not.toBe(0);
      writeFileSync(curl, `#!/usr/bin/env bash
while (( $# )); do
  if [[ $1 == --output ]]; then output=$2; shift 2; continue; fi
  last=$1; shift
done
if [[ $last == */v1/reviews ]]; then
  printf '{"key":"%s"}' "${"a".repeat(64)}" > "$output"; printf 202
else
  printf '{"status":"done"}' > "$output"; printf 200
fi
`);
      const sleep = join(dir, "sleep");
      writeFileSync(sleep, "#!/usr/bin/env bash\nexit 0\n");
      chmodSync(sleep, 0o755);
      expect(run().status).toBe(0);
      writeFileSync(curl, `#!/usr/bin/env bash
while (( $# )); do
  if [[ $1 == --output ]]; then output=$2; shift 2; continue; fi
  last=$1; shift
done
if [[ $last == */v1/reviews ]]; then
  printf '{"key":"%s"}' "${"a".repeat(64)}" > "$output"; printf 202
else
  printf '{"status":"failed"}' > "$output"; printf 200
fi
`);
      expect(run().status).not.toBe(0);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});
