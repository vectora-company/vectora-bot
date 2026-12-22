import { resolve } from "node:path";
import { z } from "zod";
import { loadHostEngine } from "./engine-loader.js";
import { HostRuntime, turnBudgetFromEnv, type HostOptions } from "./host-runtime.js";
import { SessionStore } from "./session-store.js";
import { HttpTelegramApi, type TelegramApi } from "./telegram-api.js";
import { TelegramChannel } from "./telegram-channel.js";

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
export async function runCliTelegram(env: NodeJS.ProcessEnv, deps: CliTelegramDeps = {}): Promise<void> {
  const config = parseTelegramConfig(env);
  const log = deps.log ?? ((message: string) => console.log(message));
  const options: HostOptions = {
    operator: config.VECTORA_BOT_OPERATOR,
    baseUrl: config.VECTORA_ENGINE_BASE_URL,
    model: config.VECTORA_ENGINE_MODEL,
    approvalUsers: config.VECTORA_TELEGRAM_ALLOWED_USERS,
    ...(config.VECTORA_ENGINE_API_KEY ? { apiKey: config.VECTORA_ENGINE_API_KEY } : {}),
    ...turnBudgetFromEnv(env),
  };
  const api = deps.api ?? new HttpTelegramApi(config.VECTORA_TELEGRAM_BOT_TOKEN);
  const me = await api.getMe(deps.signal);
  if (!me.is_bot) throw new Error("O token do Telegram não pertence a um bot");
  const { binding } = await loadHostEngine(env);
  const store = new SessionStore(resolve(config.VECTORA_BOT_DB_PATH));
  const channel = new TelegramChannel({
    api,
    store,
    operator: config.VECTORA_BOT_OPERATOR,
    botId: String(me.id),
    ...(me.username ? { botUsername: me.username } : {}),
    allowedUsers: config.VECTORA_TELEGRAM_ALLOWED_USERS,
    ...(config.VECTORA_TELEGRAM_ALLOWED_CHATS ? { allowedChats: config.VECTORA_TELEGRAM_ALLOWED_CHATS } : {}),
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
    if (!deps.signal) {
      process.removeListener("SIGINT", stop);
      process.removeListener("SIGTERM", stop);
    }
    store.close();
  }
}
