#!/usr/bin/env node
import { mkdirSync, readFileSync, realpathSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { runCliChat } from "./cli-chat.js";
import { runCliTelegram } from "./cli-telegram.js";
import { runCliWhatsApp } from "./cli-whatsapp.js";
import { runCliDiscord, runCliSlack } from "./cli-channels.js";
import { runCliPanel } from "./cli-panel.js";
import { createEngineReviewer } from "./engine-review.js";
import { engineSnapshot, loadEngine } from "./engine-loader.js";
import { engineSetupHint, resolveEngine, siblingEngineRoot } from "./engine-path.js";
import { GitHubReviews } from "./github.js";
import { GitHubAppResolver } from "./github-app.js";
import { SqliteReviewStore } from "./review-store.js";
import { SqliteReviewQueue, startReviewWorker } from "./review-queue.js";
import { ServicesIdentity } from "./services-identity.js";
import { readBotConfig } from "./config.js";
import { resolveRepositoryConfig } from "./bot-config.js";
import { VERSION } from "./version.js";
import { associationAllowed, startWebhookServer } from "./webhook.js";
import { TerminalReviewError } from "./review.js";
import {
  assertChannelEnabled, DeclarativeConfigReloader, fallbackCandidates, resolveEnvSecrets,
} from "./operator-config.js";

function required(env: NodeJS.ProcessEnv, key: string): string {
  const value = env[key]?.trim();
  if (!value) throw new Error(`Missing ${key}`);
  return value;
}

export async function startVectoraBot(rawEnv: NodeJS.ProcessEnv = process.env) {
  const env = resolveEnvSecrets(rawEnv);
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
  const { binding: engine, resolved } = await loadEngine(env);
  console.log(`Vectora Bot: Engine binding loaded from ${resolved.bindingDir} (${resolved.source})`);
  // Config declarativa recarregada quando o arquivo muda: salvar no painel
  // (repos, idioma, regras, provider/modelo/perfis) vale sem reiniciar.
  const reloader = new DeclarativeConfigReloader(env);
  assertChannelEnabled(reloader.current(), "github");
  const declarative = () => reloader.current().config;
  const app = new GitHubAppResolver({ appId, privateKey, repositories, installations });
  const github = new GitHubReviews(app.resolve);
  const runReview = async (target: Parameters<ReturnType<typeof createEngineReviewer>>[0],
      signal: AbortSignal) => {
    const current = declarative();
    const reviewModel = current.provider.model ?? model;
    const candidates = fallbackCandidates(current, env);
    return createEngineReviewer({
      baseUrl: current.provider.baseUrl ?? baseUrl, models: [reviewModel],
      ...(env.VECTORA_ENGINE_API_KEY ? { apiKey: env.VECTORA_ENGINE_API_KEY } : {}),
      ...(candidates.length ? { fallbackCandidates: candidates } : {}),
    }, reviewModel, engine)(target, signal);
  };
  const dbPath = resolve(env.VECTORA_BOT_DB_PATH ?? "./data/vectora-bot.sqlite");
  mkdirSync(dirname(dbPath), { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(dbPath);
  try {
    db.exec("PRAGMA busy_timeout = 5000");
    const store = new SqliteReviewStore(db);
    const queue = new SqliteReviewQueue(db);
    const policy = { allowedAssociations: config.allowedAssociations, allowForks: config.allowForks };
    const host = { authenticate: async () => false, resolveTarget: async (input: Parameters<typeof github.target>[0]) => {
        if (!await authorizeHosted()) return null;
        // Repo desabilitado na config: terminal antes de buscar contexto/modelo.
        const resolved = resolveRepositoryConfig(declarative(), input.repository);
        if (!resolved.enabled) return null;
        const target = await github.target(input);
        if (!target) return null;
        // Autor/fork/draft conferidos no dado autoritativo antes do gasto.
        if (target.draft) return null;
        if (target.authorAssociation !== undefined &&
            !associationAllowed(target.authorAssociation, policy) &&
            input.trigger !== "review_requested" && input.trigger !== "mention") return null;
        if (target.fromFork && !config.allowForks &&
            input.trigger !== "review_requested" && input.trigger !== "mention") return null;
        return { ...target, language: resolved.language, rules: resolved.rules };
      },
      publishOnce: (input: Parameters<typeof github.publish>[0], result: Parameters<typeof github.publish>[1],
        key: string) => authorizeHosted().then((allowed) => {
          if (!allowed) throw new TerminalReviewError("Hosted entitlement is required");
          if (!resolveRepositoryConfig(declarative(), input.repository).enabled)
            throw new TerminalReviewError("Repository is not enabled in bot configuration");
          return github.publish(input, result, key);
        }), runReview: async (target: Parameters<typeof runReview>[0], signal: AbortSignal) => {
          if (!resolveRepositoryConfig(declarative(), target.repository).enabled)
            throw new TerminalReviewError("Repository is not enabled in bot configuration");
          return runReview(target, signal);
        }, store };
    let botLogin = config.VECTORA_GITHUB_BOT_LOGIN;
    if (!botLogin) {
      try { botLogin = await app.botLogin(); }
      catch { console.error("Vectora Bot: não foi possível derivar o login do bot; review_requested desativado"); }
    }
    const server = startWebhookServer({ secret, port, hostname: config.VECTORA_WEBHOOK_HOST,
      ...(env.VECTORA_REVIEW_TOKEN?.trim() ? { reviewToken: env.VECTORA_REVIEW_TOKEN.trim() } : {}),
      ...(botLogin ? { botLogin } : {}),
      allowedAssociations: config.allowedAssociations,
      allowForks: config.allowForks,
      maxReviewsPerDay: config.VECTORA_GITHUB_MAX_REVIEWS_PER_DAY,
      isRepositoryEnabled: (repository) =>
        resolveRepositoryConfig(declarative(), repository).enabled,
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

export const USAGE = `Vectora Bot ${VERSION} — self-hosted agent in your channels, with your own model.

Usage:
  vectora-bot [serve]       Start the webhook/review server (default)
  vectora-bot chat           Chat local com sessões e aprovações
  vectora-bot telegram       Canal Telegram (long polling, allowlist)
  vectora-bot whatsapp       Canal WhatsApp direto (sessão pareada local)
  vectora-bot slack          Canal Slack (Socket Mode direto)
  vectora-bot discord        Canal Discord (Gateway direto)
  vectora-bot panel          Painel de controle local (sem chat)
  vectora-bot config-check  Validate configuration without network access
  vectora-bot identity      Validate a Vectora token against Services
  vectora-bot engine        Show the resolved Engine checkout, contract snapshot and binding status
  vectora-bot backup <path>   Backup online do ledger SQLite via Engine (nunca sobrescreve)
  vectora-bot restore <path>  Restaura backup verificado (para os escritores antes; guarda .replaced)
  vectora-bot --help        Show this help
  vectora-bot --version     Show the version

Configuration is via environment variables; see docs/integration.md.`;

export interface CliIo {
  log(message: string): void;
  error(message: string): void;
}

const defaultIo: CliIo = {
  log: (message) => console.log(message),
  error: (message) => console.error(message),
};

/** Returns the process exit code; serve keeps running until signalled. */
export async function main(
  argv: readonly string[] = process.argv.slice(2),
  rawEnv: NodeJS.ProcessEnv = process.env,
  io: CliIo = defaultIo,
): Promise<number> {
  const [command, ...rest] = argv;
  const env = resolveEnvSecrets(rawEnv);
  try {
    if (rest.length && command !== "backup" && command !== "restore")
      throw new Error(`Unexpected arguments: ${rest.join(" ")}`);
    switch (command) {
      case undefined:
      case "serve": {
        if (rest.length) throw new Error(`Unexpected arguments: ${rest.join(" ")}`);
        const app = await startVectoraBot(env);
        app.server.on("error", () => { io.error("Vectora Bot: HTTP server failed"); process.exitCode = 1; });
        app.server.on("listening", () => io.log("Vectora Bot webhook server listening"));
        for (const signal of ["SIGINT", "SIGTERM"] as const) {
          process.once(signal, () => { void app.close().catch(() => { process.exitCode = 1; }); });
        }
        return 0;
      }
      case "chat":
        await runCliChat(env);
        return 0;
      case "telegram":
        await runCliTelegram(env);
        return 0;
      case "whatsapp":
        await runCliWhatsApp(env);
        return 0;
      case "slack":
        await runCliSlack(env);
        return 0;
      case "discord":
        await runCliDiscord(env);
        return 0;
      case "panel":
        await runCliPanel(env);
        return 0;
      case "config-check": {
        const config = readBotConfig(env);
        new GitHubAppResolver({ appId: config.VECTORA_GITHUB_APP_ID,
          privateKey: readFileSync(config.VECTORA_GITHUB_PRIVATE_KEY_PATH, "utf8"),
          repositories: config.repositories, installations: config.installations });
        if (config.VECTORA_BOT_MODE === "hosted") new ServicesIdentity(config.VECTORA_SERVICES_URL!);
        const engine = resolveEngine(env);
        const declarative = new DeclarativeConfigReloader(env).current();
        const botConfig = declarative.config;
        io.log(JSON.stringify({ valid: engine?.built === true, mode: config.VECTORA_BOT_MODE,
          botConfig: { version: botConfig.version, language: botConfig.language,
            path: declarative.path, fromFile: declarative.fromFile,
            repositoriesMode: botConfig.repositories.mode,
            configuredRepositories: botConfig.repositories.names.length,
            channels: Object.fromEntries(Object.entries(botConfig.channels)
              .map(([name, channel]) => [name, channel.enabled])),
            providerProfiles: botConfig.provider.profiles.map((profile) => profile.name),
            fallback: botConfig.provider.fallback },
          repositories: config.repositories.length, installations: config.installations.length,
          engine: engine ? { source: engine.source, bindingDir: engine.bindingDir, built: engine.built } : null,
          networkVerified: false }));
        return engine?.built ? 0 : 1;
      }
      case "identity": {
        const identity = new ServicesIdentity(required(env, "VECTORA_SERVICES_URL"));
        const license = await identity.validate(required(env, "VECTORA_TOKEN"));
        io.log(JSON.stringify({ valid: license.valid, tier: license.tier, status: license.status }));
        return license.valid ? 0 : 1;
      }
      case "engine": {
        const engine = resolveEngine(env);
        const loaded = engine?.built ? await loadEngine(env) : null;
        io.log(JSON.stringify({
          contracts: loaded ? engineSnapshot(loaded.binding) : null,
          siblingEngine: siblingEngineRoot(),
          resolved: engine
            ? { source: engine.source, root: engine.root, bindingDir: engine.bindingDir, built: engine.built }
            : null,
          ...(engine?.built ? {} : { hint: engineSetupHint(engine) }),
        }, null, 2));
        return engine?.built ? 0 : 1;
      }
      case "backup":
      case "restore": {
        if (rest.length !== 1) throw new Error(`Usage: vectora-bot ${command} <path>`);
        const { binding } = await loadEngine(env);
        const dbPath = resolve(env.VECTORA_BOT_DB_PATH?.trim() || "./data/vectora-bot.sqlite");
        const target = resolve(rest[0]!);
        if (command === "backup") {
          if (!binding.sqliteLedgerBackupOnline || !binding.sqliteLedgerVerifyBackup)
            throw new Error("Binding da Engine sem backup de ledger; reconstrua o checkout irmão");
          const report = await binding.sqliteLedgerBackupOnline(dbPath, target);
          const verified = await binding.sqliteLedgerVerifyBackup(target);
          io.log(JSON.stringify({ backup: target, ...report, verified }));
          return 0;
        }
        if (!binding.sqliteLedgerVerifyBackup || !binding.sqliteLedgerRestore)
          throw new Error("Binding da Engine sem restore de ledger; reconstrua o checkout irmão");
        const verified = await binding.sqliteLedgerVerifyBackup(target);
        const report = await binding.sqliteLedgerRestore(target, dbPath, true);
        io.log(JSON.stringify({ restored: dbPath, from: target, verified, ...report }));
        return 0;
      }
      case "help":
      case "--help":
      case "-h":
        io.log(USAGE);
        return 0;
      case "version":
      case "--version":
      case "-v":
        io.log(VERSION);
        return 0;
      default:
        io.error(`Unknown command: ${command}\n\n${USAGE}`);
        return 2;
    }
  } catch (error) {
    io.error(error instanceof Error ? error.message : "Vectora Bot failed");
    return 1;
  }
}

function isMainModule(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return realpathSync(resolve(entry)) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return resolve(entry) === fileURLToPath(import.meta.url);
  }
}

if (isMainModule()) {
  void main().then((code) => {
    if (code !== 0) process.exitCode = code;
  });
}
