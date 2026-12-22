import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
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

export const BOT_CONFIG_VERSION = 2;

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
const botConfigSchema = z.strictObject({
  version: z.literal(BOT_CONFIG_VERSION),
  persona: z.strictObject({
    name: z.string().trim().min(1).max(80).default("Vectora Bot"),
    instructions: z.string().max(8000).default(""),
  }).default({ name: "Vectora Bot", instructions: "" }),
  provider: z.strictObject({
    baseUrl: z.string().url().refine((value) => {
      const url = new URL(value);
      return ["http:", "https:"].includes(url.protocol) && !url.username && !url.password;
    }).optional(),
    model: z.string().trim().min(1).max(256).optional(),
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
export function saveBotConfig(path: string, config: BotConfig): BotConfig {
  const normalized = normalize(botConfigSchema.parse(config));
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const temporary = `${path}.tmp-${process.pid}`;
  writeFileSync(temporary, `${JSON.stringify(normalized, null, 2)}\n`, { mode: 0o600 });
  renameSync(temporary, path);
  return normalized;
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
