import { reportChannelHealth } from "./panel-health.js";
import { resolve } from "node:path";
import { z } from "zod";
import type { ChannelAdapter, ChannelIdentity } from "./channel.js";
import { DiscordChannel } from "./discord-channel.js";
import { loadHostEngine } from "./engine-loader.js";
import { HostRuntime, turnBudgetFromEnv, type HostOptions } from "./host-runtime.js";
import { SessionStore } from "./session-store.js";
import { SlackChannel } from "./slack-channel.js";
import {
  assertChannelEnabled, effectiveAllowedThreads, effectiveAllowedUsers,
  hostOptionsFromConfig, loadDeclarativeConfig, resolveEnvSecrets, startConfigReload,
} from "./operator-config.js";


const list = z.string().trim().min(1).transform((value) =>
  [...new Set(value.split(",").map((part) => part.trim()).filter(Boolean))]);
const base = {
  VECTORA_ENGINE_MODEL: z.string().trim().min(1),
  VECTORA_ENGINE_BASE_URL: z.string().url().refine((value) => {
    const url = new URL(value);
    return ["http:", "https:"].includes(url.protocol) && !url.username && !url.password;
  }),
  VECTORA_ENGINE_API_KEY: z.string().trim().min(1).optional(),
  VECTORA_BOT_DB_PATH: z.string().trim().min(1).default("./data/vectora-bot.sqlite"),
  VECTORA_BOT_OPERATOR: z.string().trim().min(1).max(128).default("local"),
};
const slackConfig = z.object({
  ...base,
  VECTORA_SLACK_APP_TOKEN: z.string().trim().regex(/^xapp-/),
  VECTORA_SLACK_BOT_TOKEN: z.string().trim().regex(/^xoxb-/),
  VECTORA_SLACK_ALLOWED_USERS: list,
  VECTORA_SLACK_ALLOWED_CHANNELS: list.optional(),
});
const discordConfig = z.object({
  ...base,
  VECTORA_DISCORD_BOT_TOKEN: z.string().trim().min(20),
  VECTORA_DISCORD_ALLOWED_USERS: list,
  VECTORA_DISCORD_ALLOWED_CHANNELS: list.optional(),
  VECTORA_DISCORD_ALLOWED_GUILDS: list.optional(),
});

function parse<T>(schema: z.ZodType<T>, env: NodeJS.ProcessEnv, name: string): T {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    throw new Error(`Configuração do ${name} inválida: ` +
      parsed.error.issues.map((issue) => issue.path.join(".")).join(", "));
  }
  return parsed.data;
}

interface RunnableChannel extends ChannelAdapter {
  attach(handlers: {
    receive(message: Parameters<HostRuntime["receive"]>[0]): Promise<void>;
    approve(answer: Parameters<HostRuntime["approve"]>[0]): Promise<void>;
  }): void;
  run(signal: AbortSignal): Promise<void>;
  isAuthorizedIdentity(identity: ChannelIdentity): boolean;
  setAllowedUsers(users: readonly string[], channels?: readonly string[]): void;
}

async function runChannel(
  rawEnv: NodeJS.ProcessEnv,
  channelName: "slack" | "discord",
  config: z.infer<typeof slackConfig> | z.infer<typeof discordConfig>,
  create: (store: SessionStore, allowedUsers: string[], allowedThreads?: string[], health?: ReturnType<typeof reportChannelHealth>) => RunnableChannel,
  envAllowedUsers: readonly string[],
  envAllowedThreads: readonly string[] | undefined,
  signal?: AbortSignal,
): Promise<void> {
  const env = resolveEnvSecrets(rawEnv);
  const declarative = loadDeclarativeConfig(env);
  assertChannelEnabled(declarative, channelName);
  const allowedUsers = effectiveAllowedUsers(declarative, channelName, envAllowedUsers);
  const allowedThreads = effectiveAllowedThreads(declarative, channelName, envAllowedThreads);
  const { binding } = await loadHostEngine(env);
  const store = new SessionStore(resolve(config.VECTORA_BOT_DB_PATH));
  const health = reportChannelHealth(store, channelName, () => binding.runContractVersion() === 1);
  const channel = create(store, allowedUsers, allowedThreads, health);
  const baseOptions = {
    operator: config.VECTORA_BOT_OPERATOR,
    baseUrl: config.VECTORA_ENGINE_BASE_URL,
    model: config.VECTORA_ENGINE_MODEL,
    approvalUsers: allowedUsers,
    ...(config.VECTORA_ENGINE_API_KEY ? { apiKey: config.VECTORA_ENGINE_API_KEY } : {}),
    ...turnBudgetFromEnv(env),
  };
  const options: HostOptions = hostOptionsFromConfig(declarative, env, baseOptions);
  const runtime = new HostRuntime(binding, store, channel, {
    ...options, channelName,
    authorizeIdentity: (identity) => channel.isAuthorizedIdentity(identity),
  });
  channel.attach({
    receive: (message) => runtime.receive(message),
    approve: (answer) => runtime.approve(answer),
  });
  const controller = new AbortController();
  const effectiveSignal = signal ?? controller.signal;
  const stop = () => controller.abort();
  if (!signal) {
    process.once("SIGINT", stop);
    process.once("SIGTERM", stop);
  }
  const stopSweep = runtime.startSweep();
  const stopReload = startConfigReload(env, (next) => {
    const users = effectiveAllowedUsers(next, channelName, envAllowedUsers);
    channel.setAllowedUsers(users, effectiveAllowedThreads(next, channelName, envAllowedThreads));
    runtime.updateOptions(hostOptionsFromConfig(next, env,
      { ...baseOptions, approvalUsers: users }));
  });
  try {
    for (const identity of store.listIdentities({
      channel: channelName, operator: config.VECTORA_BOT_OPERATOR,
    })) {
      if (!channel.isAuthorizedIdentity(identity)) continue;
      try { await runtime.resume(identity); }
      catch (error) {
        console.error(`${channelName}: sessão ${identity.thread} não retomada: ` +
          (error instanceof Error ? error.message : "erro"));
      }
    }
    await channel.run(effectiveSignal);
  } finally {
    stopSweep();
    stopReload();
    if (!signal) {
      process.removeListener("SIGINT", stop);
      process.removeListener("SIGTERM", stop);
    }
    health.stop();
    store.close();
  }
}

export async function runCliSlack(env: NodeJS.ProcessEnv, signal?: AbortSignal): Promise<void> {
  const config = parse(slackConfig, env, "Slack");
  await runChannel(env, "slack", config, (store, allowedUsers, allowedThreads, health) => new SlackChannel({
    ...(health ? { onHealth: health.connection } : {}),
    store,
    operator: config.VECTORA_BOT_OPERATOR,
    appToken: config.VECTORA_SLACK_APP_TOKEN,
    botToken: config.VECTORA_SLACK_BOT_TOKEN,
    allowedUsers,
    ...(allowedThreads ? { allowedChannels: allowedThreads } : {}),
  }), config.VECTORA_SLACK_ALLOWED_USERS, config.VECTORA_SLACK_ALLOWED_CHANNELS, signal);
}

export async function runCliDiscord(env: NodeJS.ProcessEnv, signal?: AbortSignal): Promise<void> {
  const config = parse(discordConfig, env, "Discord");
  await runChannel(env, "discord", config, (store, allowedUsers, allowedThreads, health) => new DiscordChannel({
    ...(health ? { onHealth: health.connection } : {}),
    store,
    operator: config.VECTORA_BOT_OPERATOR,
    botToken: config.VECTORA_DISCORD_BOT_TOKEN,
    allowedUsers,
    ...(allowedThreads ? { allowedChannels: allowedThreads } : {}),
    ...(config.VECTORA_DISCORD_ALLOWED_GUILDS
      ? { allowedGuilds: config.VECTORA_DISCORD_ALLOWED_GUILDS } : {}),
  }), config.VECTORA_DISCORD_ALLOWED_USERS, config.VECTORA_DISCORD_ALLOWED_CHANNELS, signal);
}
