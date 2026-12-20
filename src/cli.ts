import { mkdirSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { createEngineReviewer } from "./engine-review";
import { GitHubReviews } from "./github";
import { GitHubAppResolver } from "./github-app";
import { SqliteReviewStore } from "./review-store";
import { SqliteReviewQueue, startReviewWorker } from "./review-queue";
import { ServicesIdentity } from "./services-identity";
import { readBotConfig } from "./config";
import { startWebhookServer } from "./webhook";

function required(env: NodeJS.ProcessEnv, key: string): string {
  const value = env[key]?.trim();
  if (!value) throw new Error(`Missing ${key}`);
  return value;
}

export function startVectoraBot(env: NodeJS.ProcessEnv = process.env) {
  const config = readBotConfig(env);
  const mode = config.VECTORA_BOT_MODE;
  const identity = mode === "hosted"
    ? new ServicesIdentity(required(env, "VECTORA_SERVICES_URL")) : null;
  const hostedToken = identity ? required(env, "VECTORA_HOSTED_ACCOUNT_TOKEN") : null;
  const authorizeHosted = async () => {
    return !identity || !hostedToken || await identity.hasHosted(hostedToken);
  };
  const appId = config.VECTORA_GITHUB_APP_ID;
  const privateKey = readFileSync(config.VECTORA_GITHUB_PRIVATE_KEY_PATH, "utf8");
  const secret = config.VECTORA_GITHUB_WEBHOOK_SECRET;
  const { repositories, installations } = config;
  const model = config.VECTORA_ENGINE_MODEL;
  const baseUrl = config.VECTORA_ENGINE_BASE_URL;
  const port = config.VECTORA_WEBHOOK_PORT;
  const app = new GitHubAppResolver({ appId, privateKey, repositories, installations });
  const github = new GitHubReviews(app.resolve);
  const runReview = createEngineReviewer({ baseUrl, models: [model],
    ...(env.VECTORA_ENGINE_API_KEY ? { apiKey: env.VECTORA_ENGINE_API_KEY } : {}) }, model);
  const dbPath = resolve(env.VECTORA_BOT_DB_PATH ?? "./data/vectora-bot.sqlite");
  mkdirSync(dirname(dbPath), { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(dbPath);
  try {
    db.exec("PRAGMA busy_timeout = 5000");
    const store = new SqliteReviewStore(db);
    const queue = new SqliteReviewQueue(db);
    const host = { authenticate: async () => false, resolveTarget: async (input: Parameters<typeof github.target>[0]) => {
        if (!await authorizeHosted()) return null;
        return github.target(input);
      },
      publishOnce: (input: Parameters<typeof github.publish>[0], result: Parameters<typeof github.publish>[1],
        key: string) => authorizeHosted().then((allowed) => {
          if (!allowed) throw new Error("Hosted entitlement is required");
          return github.publish(input, result, key);
        }), runReview, store };
    const server = startWebhookServer({ secret, port, hostname: config.VECTORA_WEBHOOK_HOST,
      ...(env.VECTORA_REVIEW_TOKEN?.trim() ? { reviewToken: env.VECTORA_REVIEW_TOKEN.trim() } : {}),
      host, queue });
    const stopWorker = startReviewWorker(queue, host);
    let closing: Promise<void> | undefined;
    return { server, close: () => closing ??= (async () => {
      const closed = new Promise<void>((resolveClose, reject) =>
        server.close((error) => error ? reject(error) : resolveClose()));
      await Promise.all([closed, stopWorker()]);
      db.close();
    })() };
  } catch (error) {
    db.close();
    throw error;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv[2] === "identity") {
    void (async () => {
      const identity = new ServicesIdentity(required(process.env, "VECTORA_SERVICES_URL"));
      const license = await identity.validate(required(process.env, "VECTORA_TOKEN"));
      console.log(JSON.stringify({ valid: license.valid, tier: license.tier, status: license.status }));
      if (!license.valid) process.exitCode = 1;
    })().catch(() => { console.error("Vectora Bot: identity validation failed"); process.exitCode = 1; });
  } else if (process.argv[2] === "config-check") {
    try {
      const config = readBotConfig(process.env);
      new GitHubAppResolver({ appId: config.VECTORA_GITHUB_APP_ID,
        privateKey: readFileSync(config.VECTORA_GITHUB_PRIVATE_KEY_PATH, "utf8"),
        repositories: config.repositories, installations: config.installations });
      if (config.VECTORA_BOT_MODE === "hosted") new ServicesIdentity(config.VECTORA_SERVICES_URL!);
      console.log(JSON.stringify({ valid: true, mode: config.VECTORA_BOT_MODE,
        repositories: config.repositories.length, installations: config.installations.length,
        networkVerified: false }));
    } catch (error) {
      console.error(error instanceof Error ? error.message : "Invalid configuration");
      process.exitCode = 1;
    }
  } else try {
    const app = startVectoraBot();
    app.server.on("error", () => { console.error("Vectora Bot: HTTP server failed"); process.exitCode = 1; });
    app.server.on("listening", () => console.log("Vectora Bot webhook server listening"));
    for (const signal of ["SIGINT", "SIGTERM"] as const) {
      process.once(signal, () => { void app.close().catch(() => { process.exitCode = 1; }); });
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : "Vectora Bot startup failed");
    process.exitCode = 1;
  }
}
