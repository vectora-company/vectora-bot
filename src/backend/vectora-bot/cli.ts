import { mkdirSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { createEngineReviewer } from "./engine-review";
import { GitHubReviews } from "./github";
import { GitHubAppResolver } from "./github-app";
import { SqliteReviewStore } from "./review-store";
import { SqliteReviewQueue, startReviewWorker } from "./review-queue";
import { startWebhookServer } from "./webhook";

function required(env: NodeJS.ProcessEnv, key: string): string {
  const value = env[key]?.trim();
  if (!value) throw new Error(`Missing ${key}`);
  return value;
}

export function startVectoraBot(env: NodeJS.ProcessEnv = process.env) {
  const appId = required(env, "VECTORA_GITHUB_APP_ID");
  const privateKey = readFileSync(required(env, "VECTORA_GITHUB_PRIVATE_KEY_PATH"), "utf8");
  const secret = required(env, "VECTORA_GITHUB_WEBHOOK_SECRET");
  const repositories = required(env, "VECTORA_GITHUB_REPOSITORIES").split(",").map((s) => s.trim());
  const installations = required(env, "VECTORA_GITHUB_INSTALLATIONS").split(",").map((s) => Number(s.trim()));
  const model = required(env, "VECTORA_ENGINE_MODEL");
  const baseUrl = required(env, "VECTORA_ENGINE_BASE_URL");
  const parsedUrl = new URL(baseUrl);
  if (!["http:", "https:"].includes(parsedUrl.protocol) || parsedUrl.username || parsedUrl.password) {
    throw new Error("Invalid VECTORA_ENGINE_BASE_URL");
  }
  const port = Number(env.VECTORA_WEBHOOK_PORT ?? "3000");
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Invalid VECTORA_WEBHOOK_PORT");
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
    const host = { authenticate: async () => false, resolveTarget: (input: Parameters<typeof github.target>[0]) => github.target(input),
      publishOnce: (input: Parameters<typeof github.publish>[0], result: Parameters<typeof github.publish>[1],
        key: string) => github.publish(input, result, key), runReview, store };
    const server = startWebhookServer({ secret, port, hostname: env.VECTORA_WEBHOOK_HOST ?? "127.0.0.1",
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
  try {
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
