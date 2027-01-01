// Ligação da configuração declarativa (painel/arquivo) aos consumidores.
//
// Precedência: arquivo de configuração versionada, quando existe, manda em
// persona/provider/modelo/canais/idioma/regras; variáveis de ambiente são
// o padrão e onde moram os segredos. Sem arquivo, o comportamento é o
// histórico (só ambiente) — inclusive canais habilitados pelo comando.
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import {
  loadBotConfig, resolveProviderProfiles, type BotConfig,
} from "./bot-config.js";
import type { FallbackCandidateSettings } from "./engine-contract.js";
import type { HostOptions } from "./host-runtime.js";
import { CredentialVault, vaultEnvironment } from "./integrations.js";
import { DECISION_KEY_VARIABLE, decisionConfigFromSettings } from "./decision.js";

/** Caminho padrão único da configuração versionada (serve/panel/config-check/canais). */
export const DEFAULT_BOT_CONFIG_PATH = "./data/vectora-bot.json";

export function botConfigPath(env: NodeJS.ProcessEnv = process.env): string {
  return resolve(env.VECTORA_BOT_CONFIG_PATH?.trim() || DEFAULT_BOT_CONFIG_PATH);
}

export interface DeclarativeConfig {
  config: BotConfig;
  path: string;
  /** false quando o arquivo não existe e vale o padrão + ambiente. */
  fromFile: boolean;
}

export function loadDeclarativeConfig(env: NodeJS.ProcessEnv = process.env): DeclarativeConfig {
  const path = botConfigPath(env);
  return { config: loadBotConfig(path), path, fromFile: existsSync(path) };
}

/** Recarrega quando o arquivo muda (painel salva sem reiniciar o serve). */
export class DeclarativeConfigReloader {
  private cached: DeclarativeConfig;
  private mtimeMs = -1;
  constructor(private readonly env: NodeJS.ProcessEnv = process.env) {
    this.cached = loadDeclarativeConfig(env);
    this.mtimeMs = this.stat();
  }
  private stat(): number {
    try { return statSync(this.cached.path).mtimeMs; } catch { return -1; }
  }
  current(): DeclarativeConfig {
    const mtime = this.stat();
    if (mtime !== this.mtimeMs) {
      this.cached = loadDeclarativeConfig(this.env);
      this.mtimeMs = mtime;
    }
    return this.cached;
  }
}

/** Segredos *_FILE: lê o arquivo quando a variável direta não está setada. */
export function resolveEnvSecrets(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  let resolved = { ...env };
  // Cofre do painel alimenta o runtime; ambiente explícito sempre vence.
  try {
    const credentialsPath = resolve(env.VECTORA_BOT_CREDENTIALS_PATH?.trim() ||
      join(dirname(botConfigPath(env)), "vectora-bot-credentials.json"));
    resolved = vaultEnvironment(resolved, new CredentialVault(credentialsPath).load());
  } catch { /* cofre ausente/inválido não impede subir só com ambiente */ }
  for (const [key, value] of Object.entries(env)) {
    if (!key.endsWith("_FILE") || !value?.trim()) continue;
    const base = key.slice(0, -"_FILE".length);
    if (resolved[base]?.trim()) continue;
    try {
      resolved[base] = readFileSync(value.trim(), "utf8").trim();
    } catch {
      throw new Error(`Não foi possível ler o segredo de ${key}`);
    }
  }
  return resolved;
}

/** Tokens fracos são recusados na subida, não só no painel. */
export function assertStrongToken(name: string, value: string | undefined, min = 16): void {
  if (value !== undefined && value.trim().length < min)
    throw new Error(`${name} precisa de ao menos ${min} caracteres`);
}

export function isLoopbackUrl(value: string): boolean {
  try {
    const host = new URL(value).hostname.toLowerCase();
    return host === "localhost" || host === "::1" || host.startsWith("127.");
  } catch { return false; }
}

/** Provider http remoto expõe chave/prompt em claro: recusa sem opt-in. */
export function assertProviderUrl(name: string, value: string, env: NodeJS.ProcessEnv): void {
  let url: URL;
  try { url = new URL(value); } catch { throw new Error(`${name} inválida`); }
  if (url.protocol === "http:" && !isLoopbackUrl(value) &&
      env.VECTORA_ALLOW_INSECURE_PROVIDER?.trim() !== "true")
    throw new Error(
      `${name} usa http remoto; use https ou defina VECTORA_ALLOW_INSECURE_PROVIDER=true`);
}

export type ChannelName = keyof BotConfig["channels"];

/** Canal desabilitado no arquivo impede a subida do comando do canal. */
export function assertChannelEnabled(declarative: DeclarativeConfig, channel: ChannelName): void {
  if (declarative.fromFile && !declarative.config.channels[channel].enabled)
    throw new Error(
      `Canal ${channel} desabilitado na configuração (${declarative.path}); habilite no painel ou no arquivo e reinicie`);
}

/** Allowlist efetiva: lista do arquivo quando preenchida, senão a do ambiente. */
export function effectiveAllowedUsers(
  declarative: DeclarativeConfig, channel: ChannelName, envUsers: readonly string[],
): string[] {
  const configured = declarative.config.channels[channel].allowedUsers;
  return declarative.fromFile && configured.length ? [...configured] : [...envUsers];
}

export function effectiveAllowedThreads(
  declarative: DeclarativeConfig, channel: ChannelName, envThreads?: readonly string[],
): string[] | undefined {
  const configured = declarative.config.channels[channel].allowedThreads;
  if (declarative.fromFile && configured.length) return [...configured];
  return envThreads ? [...envThreads] : undefined;
}

export function personaFromConfig(config: BotConfig): string {
  const parts = [
    `Você é ${config.persona.name}.`,
    config.persona.instructions.trim(),
    `Responda em ${config.language}, salvo se o usuário pedir outro idioma.`,
    config.rules.trim() ? `Regras do operador:\n${config.rules.trim()}` : "",
  ].filter(Boolean);
  return parts.join("\n\n").slice(0, 4096);
}

export function fallbackCandidates(
  config: BotConfig, env: NodeJS.ProcessEnv,
): FallbackCandidateSettings[] {
  return resolveProviderProfiles(config, env).map((profile) => ({
    model_id: profile.model,
    client: profile.protocol === "native"
      ? { protocol: "native" as const, settings: {
          provider: profile.provider as "anthropic" | "google" | "cohere" | "ollama" | "openai_responses",
          ...(profile.baseUrl ? { base_url: profile.baseUrl } : {}),
          ...(profile.apiKey ? { api_key: profile.apiKey } : {}),
        } }
      : { protocol: "open_ai_compatible" as const, settings: profile.profile && profile.apiKey
          ? { profile: profile.profile,
              ...(profile.baseUrl ? { base_url: profile.baseUrl } : {}),
              api_key: profile.apiKey }
          : { base_url: profile.baseUrl ??
                (profile.profile === "openrouter"
                  ? "https://openrouter.ai/api/v1" : "https://api.openai.com/v1"),
              ...(profile.apiKey ? { api_key: profile.apiKey } : {}) } },
  }));
}

/**
 * Opções do host a partir da config declarativa + ambiente: persona,
 * provider/modelo, fallback, embeddings, transcrição e orçamento de
 * tokens. `base` traz operador/allowlist já resolvidos pelo comando.
 */
export function hostOptionsFromConfig(
  declarative: DeclarativeConfig,
  env: NodeJS.ProcessEnv,
  base: Pick<HostOptions, "operator" | "baseUrl" | "model" | "apiKey"> &
    Partial<Pick<HostOptions, "approvalUsers">> &
    Partial<HostOptions>,
): HostOptions {
  const config = declarative.config;
  const baseUrl = config.provider.baseUrl ?? base.baseUrl;
  const model = config.provider.model ?? base.model;
  assertProviderUrl("VECTORA_ENGINE_BASE_URL", baseUrl, env);
  const candidates = fallbackCandidates(config, env);
  const embeddings = config.embeddings.model ? {
    protocol: (config.embeddings.protocol ?? "open_ai_compatible") as
      "open_ai_compatible" | "open_router" | "cohere" | "voyage" | "ollama",
    ...(config.embeddings.baseUrl ? { baseUrl: config.embeddings.baseUrl } : {}),
    ...(env.VECTORA_EMBEDDINGS_API_KEY?.trim()
      ? { apiKey: env.VECTORA_EMBEDDINGS_API_KEY.trim() }
      : env.VECTORA_ENGINE_API_KEY?.trim() ? { apiKey: env.VECTORA_ENGINE_API_KEY.trim() } : {}),
    model: config.embeddings.model,
  } : undefined;
  const transcription = config.transcription.model ? {
    protocol: (config.transcription.protocol ?? "open_ai_compatible") as
      "open_ai" | "open_ai_compatible",
    ...(config.transcription.baseUrl ? { baseUrl: config.transcription.baseUrl } : {}),
    ...(env.VECTORA_TRANSCRIPTION_API_KEY?.trim()
      ? { apiKey: env.VECTORA_TRANSCRIPTION_API_KEY.trim() }
      : env.VECTORA_ENGINE_API_KEY?.trim() ? { apiKey: env.VECTORA_ENGINE_API_KEY.trim() } : {}),
    model: config.transcription.model,
    language: config.language,
  } : undefined;
  return {
    ...base,
    baseUrl,
    model,
    persona: personaFromConfig(config),
    ...(candidates.length ? { fallbackCandidates: candidates } : {}),
    ...(embeddings ? { embeddings } : {}),
    ...(transcription ? { transcription } : {}),
    ...(config.budgets.tokensPerDay ? { tokensPerDay: config.budgets.tokensPerDay } : {}),
    ...(config.budgets.tokensPerDayPerUser
      ? { tokensPerDayPerUser: config.budgets.tokensPerDayPerUser } : {}),
    ...(config.decision.enabled ? { decision: {
      config: decisionConfigFromSettings(config.decision,
        env[DECISION_KEY_VARIABLE]?.trim() || undefined),
      mode: config.decision.mode,
      surfaces: config.decision.surfaces,
    } } : {}),
  };
}

/** Recarrega a configuração declarativa a cada minuto e aplica sem reiniciar. */
export function startConfigReload(
  env: NodeJS.ProcessEnv,
  apply: (declarative: DeclarativeConfig) => void,
  intervalMs = 60_000,
): () => void {
  const reloader = new DeclarativeConfigReloader(env);
  const timer = setInterval(() => {
    try { apply(reloader.current()); } catch (error) {
      console.error(`Vectora Bot: configuração não recarregada (${error instanceof Error ? error.message : "erro"})`);
    }
  }, intervalMs);
  timer.unref();
  return () => clearInterval(timer);
}
