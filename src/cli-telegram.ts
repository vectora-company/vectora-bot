import { reportChannelHealth } from "./panel-health.js";
import { resolve } from "node:path";
import { z } from "zod";
import { loadHostEngine } from "./engine-loader.js";
import { HostRuntime, turnBudgetFromEnv, type HostOptions } from "./host-runtime.js";
import { SessionStore } from "./session-store.js";
import { HttpTelegramApi, type TelegramApi } from "./telegram-api.js";
import { TelegramChannel } from "./telegram-channel.js";
import {
  assertChannelEnabled, effectiveAllowedThreads, effectiveAllowedUsers,
  hostOptionsFromConfig, loadDeclarativeConfig, resolveEnvSecrets, startConfigReload,
} from "./operator-config.js";


const idList = (signed: boolean) =>
  z.string().trim().min(1).transform((value, ctx) => {
    const ids = value.split(",").map((part) => part.trim());
    const pattern = signed ? /^-?\d+$/u : /^\d+$/u;
    if (ids.some((id) => !pattern.test(id) || !Number.isSafeInteger(Number(id)) || Number(id) === 0)) {
      ctx.addIssue({ code: "custom", message: "lista de IDs inválida" });
      return z.NEVER;
    }
    return [...new Set(ids)];
  });

const telegramConfig = z.object({
  VECTORA_ENGINE_MODEL: z.string().trim().min(1),
  VECTORA_ENGINE_BASE_URL: z.string().url().refine((s) => {
    const u = new URL(s);
    return ["http:", "https:"].includes(u.protocol) && !u.username && !u.password;
  }),
  VECTORA_ENGINE_API_KEY: z.string().trim().min(1).optional(),
  VECTORA_BOT_DB_PATH: z.string().trim().min(1).default("./data/vectora-bot.sqlite"),
  VECTORA_BOT_OPERATOR: z.string().trim().min(1).max(128).default("local"),
  // Token do BotFather: <bot_id>:<segredo>. Nunca logar o valor.
  VECTORA_TELEGRAM_BOT_TOKEN: z.string().trim().regex(/^\d+:[A-Za-z0-9_-]{20,}$/u),
  VECTORA_TELEGRAM_ALLOWED_USERS: idList(false),
  VECTORA_TELEGRAM_ALLOWED_CHATS: idList(true).optional(),
});

export type TelegramConfig = z.infer<typeof telegramConfig>;

export function parseTelegramConfig(env: NodeJS.ProcessEnv): TelegramConfig {
  const parsed = telegramConfig.safeParse(env);
  if (!parsed.success)
    throw new Error("Configuração do Telegram inválida: " +
      parsed.error.issues.map((i) => i.path.join(".")).join(", "));
  return parsed.data;
}

export interface CliTelegramDeps {
  api?: TelegramApi;
  signal?: AbortSignal;
  log?: (message: string) => void;
}

/** Canal Telegram ponta a ponta: long polling direto, sem relay/webhook. */
export async function runCliTelegram(rawEnv: NodeJS.ProcessEnv, deps: CliTelegramDeps = {}): Promise<void> {
  const env = resolveEnvSecrets(rawEnv);
  const config = parseTelegramConfig(env);
  const declarative = loadDeclarativeConfig(env);
  assertChannelEnabled(declarative, "telegram");
  const allowedUsers = effectiveAllowedUsers(declarative, "telegram", config.VECTORA_TELEGRAM_ALLOWED_USERS);
  const allowedChats = effectiveAllowedThreads(declarative, "telegram", config.VECTORA_TELEGRAM_ALLOWED_CHATS);
  const log = deps.log ?? ((message: string) => console.log(message));
  const baseOptions = {
    operator: config.VECTORA_BOT_OPERATOR,
    baseUrl: config.VECTORA_ENGINE_BASE_URL,
    model: config.VECTORA_ENGINE_MODEL,
    approvalUsers: allowedUsers,
    ...(config.VECTORA_ENGINE_API_KEY ? { apiKey: config.VECTORA_ENGINE_API_KEY } : {}),
    ...turnBudgetFromEnv(env),
  };
  const options: HostOptions = hostOptionsFromConfig(declarative, env, baseOptions);
  const api = deps.api ?? new HttpTelegramApi(config.VECTORA_TELEGRAM_BOT_TOKEN);
  const me = await api.getMe(deps.signal);
  if (!me.is_bot) throw new Error("O token do Telegram não pertence a um bot");
  const { binding } = await loadHostEngine(env);
  const store = new SessionStore(resolve(config.VECTORA_BOT_DB_PATH));
  const health = reportChannelHealth(store, "telegram", () => binding.runContractVersion() === 1);
  const channel = new TelegramChannel({
    onHealth: health.connection,
    api,
    store,
    operator: config.VECTORA_BOT_OPERATOR,
    botId: String(me.id),
    ...(me.username ? { botUsername: me.username } : {}),
    allowedUsers,
    ...(allowedChats ? { allowedChats } : {}),
    log: (message) => console.error(message),
  });
  const runtime = new HostRuntime(binding, store, channel, {
    ...options, channelName: "telegram",
    authorizeIdentity: (identity) => channel.isAuthorizedIdentity(identity),
  });
  channel.attach({
    receive: (message) => runtime.receive(message),
    approve: (answer) => runtime.approve(answer),
  });
  const controller = new AbortController();
  const signal = deps.signal ?? controller.signal;
  const stop = () => controller.abort();
  if (!deps.signal) {
    process.once("SIGINT", stop);
    process.once("SIGTERM", stop);
  }
  const stopSweep = runtime.startSweep();
  const stopReload = startConfigReload(env, (next) => {
    const users = effectiveAllowedUsers(next, "telegram", config.VECTORA_TELEGRAM_ALLOWED_USERS);
    channel.setAllowedUsers(users,
      effectiveAllowedThreads(next, "telegram", config.VECTORA_TELEGRAM_ALLOWED_CHATS));
    runtime.updateOptions(hostOptionsFromConfig(next, env, { ...baseOptions, approvalUsers: users }));
  });
  try {
    // Retoma entregas pendentes e reapresenta aprovações das sessões já
    // conhecidas. Turno interrompido fica em recuperação manual: ele é
    // reportado e não bloqueia as demais sessões nem o polling.
    for (const identity of store.listIdentities({ channel: "telegram", operator: config.VECTORA_BOT_OPERATOR })) {
      // Resume respeita a allowlist atual: usuário removido não recebe
      // pendências nem executa turno com a chave do operador.
      if (!channel.isAuthorizedIdentity(identity)) continue;
      try {
        await runtime.resume(identity);
      } catch (error) {
        console.error(`Telegram: sessão ${identity.thread} não retomada: ` +
          (error instanceof Error ? error.message : "erro"));
      }
    }
    log(`Vectora Bot no Telegram como @${me.username ?? me.id} (long polling). Ctrl+C para encerrar.`);
    await channel.run(signal);
  } finally {
    stopSweep();
    stopReload();
    if (!deps.signal) {
      process.removeListener("SIGINT", stop);
      process.removeListener("SIGTERM", stop);
    }
    health.stop();
    store.close();
  }
}
