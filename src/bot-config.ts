import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { z } from "zod";

/**
 * Configuração declarativa versionada do Bot (base do painel local).
 *
 * Vive em arquivo JSON do operador, separado de credenciais: segredos
 * continuam só em variáveis de ambiente e nunca entram aqui. O campo
 * `version` é a versão do schema; versões antigas conhecidas são migradas
 * em memória e uma versão futura desconhecida falha sem tocar no arquivo.
 */

export const BOT_CONFIG_VERSION = 5;

const repositoryName = z.string().trim().regex(
  /^[a-zA-Z0-9][a-zA-Z0-9-]{0,38}\/[a-zA-Z0-9_.-]{1,100}$/,
).refine((repo) => ![".", ".."].includes(repo.split("/")[1] ?? ""));
const language = z.string().trim().regex(/^[a-zA-Z]{2,3}(-[a-zA-Z0-9]{2,8})*$/);
const rules = z.string().max(8000);

const repositoryOverrideSchema = z.strictObject({
  language: language.optional(),
  rules: rules.optional(),
});

const channelConfig = z.strictObject({
  enabled: z.boolean().default(false),
  allowedUsers: z.array(z.string().trim().min(1).max(128)).max(1000).default([]),
  allowedThreads: z.array(z.string().trim().min(1).max(256)).max(1000).default([]),
});
const providerUrl = z.string().url().refine((value) => {
  const url = new URL(value);
  return ["http:", "https:"].includes(url.protocol) && !url.username && !url.password;
});
const profileName = z.string().trim().regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/);
/** Perfil de provider (sem segredo: chave vem do ambiente do operador). */
const providerProfileSchema = z.strictObject({
  name: profileName,
  protocol: z.enum(["open_ai_compatible", "native"]).default("open_ai_compatible"),
  provider: z.enum(["anthropic", "google", "cohere", "ollama", "openai_responses"]).optional(),
  /** Perfil OpenAI-compatible da Engine (openrouter ganha default/atribuição). */
  profile: z.enum(["openai", "openrouter"]).optional(),
  baseUrl: providerUrl.optional(),
  model: z.string().trim().min(1).max(256),
}).refine((profile) => profile.protocol !== "native" || Boolean(profile.provider),
  { message: "perfil nativo exige provider" });
const mediaProviderSchema = z.strictObject({
  baseUrl: providerUrl.optional(),
  model: z.string().trim().min(1).max(256).optional(),
  protocol: z.string().trim().min(1).max(64).optional(),
}).default({});

/** Providers/routers da página IA: endpoint editável + modelos registrados
 * pelo operador (lista do host; a Engine não persiste registro). */
export const PROVIDER_PRESET_IDS = [
  "llamacpp", "ollama", "dmr", "huggingface", "openrouter", "ninerouter",
] as const;
export type ProviderPresetId = typeof PROVIDER_PRESET_IDS[number];
export const PROVIDER_PRESET_ENDPOINTS: Record<ProviderPresetId, string> = {
  llamacpp: "http://127.0.0.1:18080/v1",
  ollama: "http://127.0.0.1:11434",
  dmr: "http://127.0.0.1:12434/v1",
  huggingface: "https://router.huggingface.co/v1",
  openrouter: "https://openrouter.ai/api/v1",
  ninerouter: "http://localhost:20128/v1",
};
const providerPresetSchema = (id: ProviderPresetId) => z.strictObject({
  endpoint: providerUrl.default(PROVIDER_PRESET_ENDPOINTS[id]),
  registeredModels: z.array(z.string().trim().min(1).max(256)).max(200).default([]),
}).default({ endpoint: PROVIDER_PRESET_ENDPOINTS[id], registeredModels: [] });

/** Superfícies de Decision Models do desktop e propósito da Engine de cada uma. */
export const DECISION_SURFACES = [
  "hitl", "subagents", "plan_mode", "kanban", "browser",
  "mcp", "terminal", "network", "background", "connectors",
] as const;
export type DecisionSurface = typeof DECISION_SURFACES[number];
export const DECISION_SURFACE_PURPOSE: Record<DecisionSurface, string> = {
  hitl: "tool_risk", subagents: "subagent_routing", plan_mode: "task_routing",
  kanban: "task_routing", browser: "tool_risk", mcp: "tool_risk",
  terminal: "tool_risk", network: "tool_risk", background: "goal_progress",
  connectors: "evidence_support",
};
const decisionSchema = z.strictObject({
  enabled: z.boolean().default(false),
  provider: z.enum(["laya", "llama_server"]).default("laya"),
  endpoint: providerUrl.optional(),
  model: z.string().trim().min(1).max(256).optional(),
  mode: z.enum(["shadow", "advisory", "enforced"]).default("shadow"),
  surfaces: z.array(z.enum(DECISION_SURFACES)).max(DECISION_SURFACES.length)
    .default(["hitl"]),
}).default({ enabled: false, provider: "laya", mode: "shadow", surfaces: ["hitl"] });

const botConfigSchema = z.strictObject({
  version: z.literal(BOT_CONFIG_VERSION),
  persona: z.strictObject({
    name: z.string().trim().min(1).max(80).default("Vectora Bot"),
    instructions: z.string().max(8000).default(""),
  }).default({ name: "Vectora Bot", instructions: "" }),
  provider: z.strictObject({
    baseUrl: providerUrl.optional(),
    model: z.string().trim().min(1).max(256).optional(),
    /** Perfis nomeados; `fallback` ordena os candidatos da Engine. */
    profiles: z.array(providerProfileSchema).max(8).default([]),
    fallback: z.array(profileName).max(8).default([]),
    presets: z.strictObject({
      llamacpp: providerPresetSchema("llamacpp"),
      ollama: providerPresetSchema("ollama"),
      dmr: providerPresetSchema("dmr"),
      huggingface: providerPresetSchema("huggingface"),
      openrouter: providerPresetSchema("openrouter"),
      ninerouter: providerPresetSchema("ninerouter"),
    }).default({
      llamacpp: { endpoint: PROVIDER_PRESET_ENDPOINTS.llamacpp, registeredModels: [] },
      ollama: { endpoint: PROVIDER_PRESET_ENDPOINTS.ollama, registeredModels: [] },
      dmr: { endpoint: PROVIDER_PRESET_ENDPOINTS.dmr, registeredModels: [] },
      huggingface: { endpoint: PROVIDER_PRESET_ENDPOINTS.huggingface, registeredModels: [] },
      openrouter: { endpoint: PROVIDER_PRESET_ENDPOINTS.openrouter, registeredModels: [] },
      ninerouter: { endpoint: PROVIDER_PRESET_ENDPOINTS.ninerouter, registeredModels: [] },
    }),
  }).default({ profiles: [], fallback: [], presets: {
    llamacpp: { endpoint: PROVIDER_PRESET_ENDPOINTS.llamacpp, registeredModels: [] },
    ollama: { endpoint: PROVIDER_PRESET_ENDPOINTS.ollama, registeredModels: [] },
    dmr: { endpoint: PROVIDER_PRESET_ENDPOINTS.dmr, registeredModels: [] },
    huggingface: { endpoint: PROVIDER_PRESET_ENDPOINTS.huggingface, registeredModels: [] },
    openrouter: { endpoint: PROVIDER_PRESET_ENDPOINTS.openrouter, registeredModels: [] },
    ninerouter: { endpoint: PROVIDER_PRESET_ENDPOINTS.ninerouter, registeredModels: [] },
  } }),
  decision: decisionSchema,
  embeddings: mediaProviderSchema,
  transcription: mediaProviderSchema,
  budgets: z.strictObject({
    tokensPerDay: z.number().int().positive().max(1_000_000_000).optional(),
    tokensPerDayPerUser: z.number().int().positive().max(1_000_000_000).optional(),
  }).default({}),
  channels: z.strictObject({
    github: channelConfig.default({ enabled: true, allowedUsers: [], allowedThreads: [] }),
    whatsapp: channelConfig.default({ enabled: false, allowedUsers: [], allowedThreads: [] }),
    slack: channelConfig.default({ enabled: false, allowedUsers: [], allowedThreads: [] }),
    discord: channelConfig.default({ enabled: false, allowedUsers: [], allowedThreads: [] }),
    telegram: channelConfig.default({ enabled: false, allowedUsers: [], allowedThreads: [] }),
  }).default({
    github: { enabled: true, allowedUsers: [], allowedThreads: [] },
    whatsapp: { enabled: false, allowedUsers: [], allowedThreads: [] },
    slack: { enabled: false, allowedUsers: [], allowedThreads: [] },
    discord: { enabled: false, allowedUsers: [], allowedThreads: [] },
    telegram: { enabled: false, allowedUsers: [], allowedThreads: [] },
  }),
  language: language.default("pt-BR"),
  repositories: z.strictObject({
    mode: z.enum(["all", "selected"]).default("selected"),
    names: z.array(repositoryName).max(1000).default([]),
  }).default({ mode: "selected", names: [] }),
  rules: rules.default(""),
  repositoryOverrides: z.record(repositoryName, repositoryOverrideSchema).default({}),
  preferences: z.strictObject({
    theme: z.enum(["light", "dark"]).default("dark"),
    timezone: z.string().trim().regex(/^[A-Za-z_]+(?:\/[A-Za-z_+-]+)+$|^UTC$/).default("America/Sao_Paulo"),
  }).default({ theme: "dark", timezone: "America/Sao_Paulo" }),
  user: z.strictObject({
    operatorName: z.string().trim().max(80).default(""),
    approvalUsers: z.array(z.string().trim().min(1).max(128)).max(1000).default([]),
  }).default({ operatorName: "", approvalUsers: [] }),
  memory: z.strictObject({
    enabled: z.boolean().default(true),
    retentionDays: z.number().int().positive().max(3650).optional(),
  }).default({ enabled: true }),
  storage: z.strictObject({
    retentionDays: z.number().int().positive().max(3650).optional(),
  }).default({}),
});

export type BotConfig = z.infer<typeof botConfigSchema>;

export function defaultBotConfig(): BotConfig {
  return botConfigSchema.parse({ version: BOT_CONFIG_VERSION });
}

/** Migra formatos antigos conhecidos para o schema atual, sem tocar em disco. */
export function migrateBotConfig(raw: unknown): BotConfig {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    throw new Error("Invalid bot configuration: expected a JSON object");
  }
  const version = (raw as { version?: unknown }).version;
  if (version === BOT_CONFIG_VERSION) {
    const parsed = botConfigSchema.safeParse(raw);
    if (!parsed.success) {
      throw new Error(
        `Invalid bot configuration: ${parsed.error.issues.map((i) => i.path.join(".")).join(", ")}`,
      );
    }
    return normalize(parsed.data);
  }
  if (version === 4 || version === 3 || version === 2) {
    // v4 não tinha presets de provider nem decision; v3 também não tinha preferences/user/memory/storage; v2 também não tinha
    // perfis/fallback/embeddings/transcription/budgets.
    const parsed = botConfigSchema.safeParse({ ...raw, version: BOT_CONFIG_VERSION });
    if (!parsed.success) {
      throw new Error(
        `Invalid bot configuration: ${parsed.error.issues.map((i) => i.path.join(".")).join(", ")}`);
    }
    return normalize(parsed.data);
  }
  if (version === 1) {
    const previous = z.strictObject({
      version: z.literal(1),
      language: language.default("pt-BR"),
      repositories: z.strictObject({
        mode: z.enum(["all", "selected"]).default("selected"),
        names: z.array(repositoryName).max(1000).default([]),
      }).default({ mode: "selected", names: [] }),
      rules: rules.default(""),
      repositoryOverrides: z.record(repositoryName, repositoryOverrideSchema).default({}),
    }).safeParse(raw);
    if (!previous.success) throw new Error("Invalid bot configuration version 1");
    return normalize(botConfigSchema.parse({ ...previous.data, version: BOT_CONFIG_VERSION }));
  }
  if (version === 0 || version === undefined) {
    // Formato inicial sem versão: { language?, repositories?: string[] }.
    const legacy = z.strictObject({
      version: z.literal(0).optional(),
      language: language.optional(),
      repositories: z.array(repositoryName).max(1000).optional(),
    }).safeParse(raw);
    if (!legacy.success) {
      throw new Error(
        `Invalid bot configuration: ${legacy.error.issues.map((i) => i.path.join(".")).join(", ")}`,
      );
    }
    return normalize(botConfigSchema.parse({
      version: BOT_CONFIG_VERSION,
      ...(legacy.data.language ? { language: legacy.data.language } : {}),
      repositories: { mode: "selected", names: legacy.data.repositories ?? [] },
    }));
  }
  throw new Error(
    `Unsupported bot configuration version: ${String(version)} (this build supports up to ${BOT_CONFIG_VERSION})`,
  );
}

function normalize(config: BotConfig): BotConfig {
  const profileNames = new Set<string>();
  for (const profile of config.provider.profiles) {
    if (profileNames.has(profile.name))
      throw new Error(`Invalid bot configuration: perfil duplicado ${profile.name}`);
    profileNames.add(profile.name);
  }
  for (const name of config.provider.fallback)
    if (!profileNames.has(name))
      throw new Error(`Invalid bot configuration: fallback para perfil desconhecido ${name}`);
  const names = [...new Set(config.repositories.names.map((name) => name.toLowerCase()))].sort();
  const repositoryOverrides: BotConfig["repositoryOverrides"] = {};
  for (const [repo, override] of Object.entries(config.repositoryOverrides)) {
    repositoryOverrides[repo.toLowerCase()] = override;
  }
  return { ...config, repositories: { ...config.repositories, names }, repositoryOverrides };
}

/** Lê o arquivo do operador; ausente devolve o padrão, corrompido falha sem sobrescrever. */
export function loadBotConfig(path: string): BotConfig {
  if (!existsSync(path)) return defaultBotConfig();
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path, "utf8"));
  } catch {
    throw new Error(`Invalid bot configuration: ${path} is not valid JSON`);
  }
  return migrateBotConfig(raw);
}

/** Escrita atômica: temporário no mesmo diretório, permissões restritas e rename. */
function writeBotConfig(path: string, config: BotConfig): BotConfig {
  const normalized = normalize(botConfigSchema.parse(config));
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const temporary = `${path}.tmp-${randomUUID()}`;
  try {
    writeFileSync(temporary, `${JSON.stringify(normalized, null, 2)}\n`, { mode: 0o600, flag: "wx" });
    renameSync(temporary, path);
  } finally { rmSync(temporary, { force: true }); }
  return normalized;
}

/** Serialize all writers across processes. An abandoned lock requires operator inspection. */
export function updateBotConfig(path: string, update: (current: BotConfig) => BotConfig): BotConfig {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const lock = path + ".lock";
  const deadline = Date.now() + 3000;
  for (;;) {
    try { mkdirSync(lock, { mode: 0o700 }); break; }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      if (Date.now() >= deadline) throw new Error("Configuração bloqueada; verifique o processo proprietário");
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
    }
  }
  try {
    writeFileSync(lock + "/owner", String(process.pid), { mode: 0o600 });
    return writeBotConfig(path, update(loadBotConfig(path)));
  } finally { rmSync(lock, { recursive: true, force: true }); }
}

export function saveBotConfig(path: string, config: BotConfig, expected?: BotConfig): BotConfig {
  return updateBotConfig(path, current => {
    if (existsSync(path) && (!expected || JSON.stringify(current) !== JSON.stringify(expected)))
      throw new Error("Revisão da configuração desatualizada");
    return config;
  });
}

export interface ResolvedRepositoryConfig {
  enabled: boolean;
  language: string;
  rules: string;
}

/** Configuração efetiva de um repositório: idioma e regras finais para responder nele. */
export function resolveRepositoryConfig(config: BotConfig, repository: string): ResolvedRepositoryConfig {
  const normalized = repository.trim().toLowerCase();
  const enabled = config.repositories.mode === "all"
    || config.repositories.names.includes(normalized);
  const override = config.repositoryOverrides[normalized];
  const combinedRules = [config.rules.trim(), override?.rules?.trim()]
    .filter((value): value is string => Boolean(value))
    .join("\n\n");
  return {
    enabled,
    language: override?.language ?? config.language,
    rules: combinedRules,
  };
}

export interface ResolvedProviderProfile {
  name: string;
  protocol: "open_ai_compatible" | "native";
  provider?: string;
  profile?: "openai" | "openrouter";
  baseUrl?: string;
  model: string;
  apiKey?: string;
}

/**
 * Perfis na ordem de fallback configurada (ou ordem declarada), com a
 * chave vinda do ambiente: VECTORA_PROFILE_<NOME>_API_KEY ou a chave
 * geral VECTORA_ENGINE_API_KEY. Segredo nunca mora no arquivo.
 */
export function resolveProviderProfiles(
  config: BotConfig, env: NodeJS.ProcessEnv = process.env,
): ResolvedProviderProfile[] {
  const byName = new Map(config.provider.profiles.map((profile) => [profile.name, profile]));
  const ordered = config.provider.fallback.length
    ? config.provider.fallback.map((name) => byName.get(name)!)
    : config.provider.profiles;
  return ordered.map((profile) => {
    const envKey = `VECTORA_PROFILE_${profile.name.toUpperCase().replace(/[^A-Z0-9]/g, "_")}_API_KEY`;
    const apiKey = env[envKey]?.trim() || env.VECTORA_ENGINE_API_KEY?.trim() || undefined;
    return { ...profile, ...(apiKey ? { apiKey } : {}) };
  });
}
