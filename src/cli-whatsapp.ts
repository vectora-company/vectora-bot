import { reportChannelHealth } from "./panel-health.js";
import { chmodSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { z } from "zod";
import { loadHostEngine } from "./engine-loader.js";
import { HostRuntime, turnBudgetFromEnv, type HostOptions } from "./host-runtime.js";
import { SessionStore } from "./session-store.js";
import {
  WhatsAppChannel,
  normalizeWhatsAppChat,
  normalizeWhatsAppUser,
  type WhatsAppSocket,
} from "./whatsapp-channel.js";
import {
  assertChannelEnabled, effectiveAllowedThreads, effectiveAllowedUsers,
  hostOptionsFromConfig, loadDeclarativeConfig, resolveEnvSecrets, startConfigReload,
} from "./operator-config.js";


const list = z.string().trim().min(1).transform((value) =>
  [...new Set(value.split(",").map((part) => part.trim()).filter(Boolean))]);
const whatsappConfig = z.object({
  VECTORA_ENGINE_MODEL: z.string().trim().min(1),
  VECTORA_ENGINE_BASE_URL: z.string().url().refine((value) => {
    const url = new URL(value);
    return ["http:", "https:"].includes(url.protocol) && !url.username && !url.password;
  }),
  VECTORA_ENGINE_API_KEY: z.string().trim().min(1).optional(),
  VECTORA_BOT_DB_PATH: z.string().trim().min(1).default("./data/vectora-bot.sqlite"),
  VECTORA_BOT_OPERATOR: z.string().trim().min(1).max(128).default("local"),
  VECTORA_WHATSAPP_ALLOWED_USERS: list,
  VECTORA_WHATSAPP_ALLOWED_CHATS: list.optional(),
  VECTORA_WHATSAPP_AUTH_DIR: z.string().trim().min(1).default("./data/whatsapp-auth"),
  VECTORA_WHATSAPP_PAIRING_PHONE: z.string().trim().regex(/^\+?\d{8,15}$/).optional(),
});
export type WhatsAppConfig = z.infer<typeof whatsappConfig>;
export function parseWhatsAppConfig(env: NodeJS.ProcessEnv): WhatsAppConfig {
  const parsed = whatsappConfig.safeParse(env);
  if (!parsed.success) {
    throw new Error("Configuração do WhatsApp inválida: " +
      parsed.error.issues.map((issue) => issue.path.join(".")).join(", "));
  }
  if (!parsed.data.VECTORA_WHATSAPP_ALLOWED_USERS.some((user) => normalizeWhatsAppUser(user))) {
    throw new Error("Configuração do WhatsApp inválida: VECTORA_WHATSAPP_ALLOWED_USERS");
  }
  return parsed.data;
}

interface BaileysModule {
  default(options: Record<string, unknown>): WhatsAppSocket;
  useMultiFileAuthState(directory: string): Promise<{
    state: { creds: { registered?: boolean }; keys: unknown };
    saveCreds(): Promise<void>;
  }>;
  DisconnectReason?: { loggedOut?: number; restartRequired?: number };
  fetchLatestBaileysVersion?(): Promise<{ version: number[] }>;
  downloadMediaMessage?(message: unknown, type: "buffer", options: Record<string, unknown>): Promise<Uint8Array>;
}

export interface CliWhatsAppDeps {
  loadBaileys?: () => Promise<BaileysModule>;
  signal?: AbortSignal;
  log?: (message: string) => void;
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
}

async function loadBaileys(): Promise<BaileysModule> {
  const specifier = "@whiskeysockets/baileys";
  try {
    return await import(specifier) as BaileysModule;
  } catch {
    throw new Error(
      "Não foi possível carregar @whiskeysockets/baileys, dependência do Vectora Bot. " +
      "Reinstale as dependências do Bot (bun install --ignore-scripts) e rode `vectora-bot whatsapp` novamente.",
    );
  }
}

function disconnectStatus(error: unknown): number | undefined {
  const value = error as { output?: { statusCode?: number }; statusCode?: number } | undefined;
  return value?.output?.statusCode ?? value?.statusCode;
}
const defaultSleep = (ms: number, signal: AbortSignal) => new Promise<void>((resolveSleep) => {
  const timer = setTimeout(resolveSleep, ms);
  signal.addEventListener("abort", () => { clearTimeout(timer); resolveSleep(); }, { once: true });
});

/** Canal WhatsApp ponta a ponta: socket direto do operador, sem relay. */
export async function runCliWhatsApp(
  rawEnv: NodeJS.ProcessEnv,
  deps: CliWhatsAppDeps = {},
): Promise<void> {
  const env = resolveEnvSecrets(rawEnv);
  const config = parseWhatsAppConfig(env);
  const declarative = loadDeclarativeConfig(env);
  assertChannelEnabled(declarative, "whatsapp");
  const allowedUsers = effectiveAllowedUsers(declarative, "whatsapp", config.VECTORA_WHATSAPP_ALLOWED_USERS);
  const allowedChats = effectiveAllowedThreads(declarative, "whatsapp", config.VECTORA_WHATSAPP_ALLOWED_CHATS);
  const log = deps.log ?? ((message: string) => console.log(message));
  const baileys = await (deps.loadBaileys ?? loadBaileys)();
  const { binding } = await loadHostEngine(env);
  const store = new SessionStore(resolve(config.VECTORA_BOT_DB_PATH));
  const health = reportChannelHealth(store, "whatsapp", () => binding.runContractVersion() === 1);
  const channel = new WhatsAppChannel({
    store,
    operator: config.VECTORA_BOT_OPERATOR,
    allowedUsers,
    ...(allowedChats ? { allowedChats: allowedChats.map(normalizeWhatsAppChat) } : {}),
    log: (message) => console.error(message),
    ...(baileys.downloadMediaMessage
      ? { downloadAudio: (message) => baileys.downloadMediaMessage!(message, "buffer", {}) }
      : {}),
  });
  const baseOptions = {
    operator: config.VECTORA_BOT_OPERATOR,
    baseUrl: config.VECTORA_ENGINE_BASE_URL,
    model: config.VECTORA_ENGINE_MODEL,
    approvalUsers: allowedUsers.map(normalizeWhatsAppUser),
    ...(config.VECTORA_ENGINE_API_KEY ? { apiKey: config.VECTORA_ENGINE_API_KEY } : {}),
    ...turnBudgetFromEnv(env),
  };
  const options: HostOptions = hostOptionsFromConfig(declarative, env, baseOptions);
  const runtime = new HostRuntime(binding, store, channel, {
    ...options, channelName: "whatsapp",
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
  const authDir = resolve(config.VECTORA_WHATSAPP_AUTH_DIR);
  mkdirSync(authDir, { recursive: true, mode: 0o700 });
  try { chmodSync(authDir, 0o700); } catch { /* Windows ACLs differ. */ }
  let backoffMs = 1000;
  const stopSweep = runtime.startSweep();
  const stopReload = startConfigReload(env, (next) => {
    const users = effectiveAllowedUsers(next, "whatsapp", config.VECTORA_WHATSAPP_ALLOWED_USERS);
    channel.setAllowedUsers(users,
      effectiveAllowedThreads(next, "whatsapp", config.VECTORA_WHATSAPP_ALLOWED_CHATS));
    runtime.updateOptions(hostOptionsFromConfig(next, env,
      { ...baseOptions, approvalUsers: users.map(normalizeWhatsAppUser) }));
  });
  try {
    for (const identity of store.listIdentities({ channel: "whatsapp", operator: config.VECTORA_BOT_OPERATOR })) {
      if (!channel.isAuthorizedIdentity(identity)) continue;
      try { await runtime.resume(identity); }
      catch (error) {
        console.error(`WhatsApp: sessão ${identity.thread} não retomada: ` +
          (error instanceof Error ? error.message : "erro"));
      }
    }
    while (!signal.aborted) {
      const { state, saveCreds } = await baileys.useMultiFileAuthState(authDir);
      const version = await baileys.fetchLatestBaileysVersion?.().catch(() => undefined);
      const socket = baileys.default({
        auth: state,
        printQRInTerminal: false,
        markOnlineOnConnect: false,
        syncFullHistory: false,
        ...(version?.version ? { version: version.version } : {}),
      });
      health.connection("reconnecting");
      channel.bind(socket);
      socket.ev.on("creds.update", () => { void saveCreds(); });
      let pairingRequested = false;
      const closed = new Promise<{ loggedOut: boolean }>((resolveClose) => {
        socket.ev.on("connection.update", (update) => {
          if (update.qr) {
            log("WhatsApp: escaneie o QR de pareamento com o celular do operador:");
            log(update.qr);
          }
          if (update.connection === "open") {
            health.connection("connected");
            backoffMs = 1000;
            log(`Vectora Bot no WhatsApp como ${socket.user?.id ?? "operador"}. Ctrl+C para encerrar.`);
            channel.dispatchPending();
          }
          if (update.connection === "close") {
            health.connection("disconnected");
            const status = disconnectStatus(update.lastDisconnect?.error);
            resolveClose({ loggedOut: status === (baileys.DisconnectReason?.loggedOut ?? 401) });
          }
          if (!pairingRequested && config.VECTORA_WHATSAPP_PAIRING_PHONE &&
              !state.creds.registered && socket.requestPairingCode) {
            pairingRequested = true;
            void socket.requestPairingCode(config.VECTORA_WHATSAPP_PAIRING_PHONE.replace(/\D/g, ""))
              .then((code) => log(`WhatsApp: código de pareamento ${code}`))
              .catch(() => log("WhatsApp: não foi possível pedir código de pareamento; use o QR."));
          }
        });
      });
      const aborted = new Promise<{ loggedOut: boolean }>((resolveAbort) => {
        signal.addEventListener("abort", () => {
          socket.end?.();
          resolveAbort({ loggedOut: false });
        }, { once: true });
      });
      const result = await Promise.race([closed, aborted]);
      channel.unbind(socket);
      if (result.loggedOut) {
        throw new Error("WhatsApp deslogado; apague a sessão local e pareie novamente.");
      }
      if (!signal.aborted) {
        log(`WhatsApp desconectado; reconectando em ${backoffMs}ms.`);
        await (deps.sleep ?? defaultSleep)(backoffMs, signal);
        backoffMs = Math.min(backoffMs * 2, 30_000);
      }
    }
    await channel.drain();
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
