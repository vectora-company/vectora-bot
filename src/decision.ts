// Decision Models: traduz a seção `decision` da config do Bot para o
// DecisionConfig da Engine. A Engine executa (laya/llama_server); o Bot só
// persiste a escolha do operador e injeta a chave do cofre/ambiente.
import {
  DECISION_SURFACE_PURPOSE, type BotConfig, type DecisionSurface,
} from "./bot-config.js";
import type {
  DecisionConfig, DecisionPurpose, DecisionRequest,
} from "./engine-contract.js";

export type DecisionSettings = BotConfig["decision"];

/** Variável do cofre/ambiente com a chave do provider de decisão. */
export const DECISION_KEY_VARIABLE = "VECTORA_DECISION_API_KEY";
/** Variável do cofre/ambiente com a chave de um preset de provider. */
export const providerKeyVariable = (id: string) =>
  `VECTORA_PROVIDER_${id.toUpperCase().replace(/[^A-Z0-9]/g, "_")}_API_KEY`;
/** Variável do cofre/ambiente com a chave de um perfil nomeado. */
export const profileKeyVariable = (name: string) =>
  `VECTORA_PROFILE_${name.toUpperCase().replace(/[^A-Z0-9]/g, "_")}_API_KEY`;

const DEFAULT_ENDPOINTS = {
  laya: "http://127.0.0.1:8080",
  llama_server: "http://127.0.0.1:18080",
} as const;

export function decisionEndpoint(settings: DecisionSettings): string {
  return settings.endpoint ?? DEFAULT_ENDPOINTS[settings.provider];
}

function isLoopback(endpoint: string): boolean {
  try {
    const host = new URL(endpoint).hostname.toLowerCase();
    return host === "localhost" || host === "::1" || host.startsWith("127.");
  } catch { return false; }
}

/**
 * DecisionConfig da Engine a partir da config do Bot: um provider
 * (laya ou llama_server) e uma regra por propósito das superfícies
 * habilitadas. Sem superfícies, a regra de tool_risk mantém o teste e o
 * runtime funcionais quando o operador liga a seção.
 */
export function decisionConfigFromSettings(
  settings: DecisionSettings, apiKey?: string,
): DecisionConfig {
  const endpoint = decisionEndpoint(settings);
  const remote = !isLoopback(endpoint);
  const purposes = new Set<DecisionPurpose>(
    settings.surfaces.map(
      (surface) => DECISION_SURFACE_PURPOSE[surface as DecisionSurface] as DecisionPurpose),
  );
  if (!purposes.size) purposes.add("tool_risk");
  return {
    providers: {
      [settings.provider]: {
        remote,
        client: {
          protocol: settings.provider,
          settings: {
            base_url: endpoint,
            ...(apiKey ? { api_key: apiKey } : {}),
          },
        },
      },
    },
    rules: Object.fromEntries([...purposes].map((purpose) => [purpose, {
      provider: settings.provider,
      ...(settings.model ? { model: settings.model } : {}),
      mode: settings.mode,
      min_confidence: 0.5,
      timeout_ms: 10_000,
      allow_remote: remote,
      on_failure: "abstain" as const,
    }])),
  };
}

/** Pergunta padrão de risco de ferramenta (superfície HITL/terminal/MCP...). */
export function toolRiskRequest(
  tools: readonly string[], channel?: string,
): DecisionRequest {
  return {
    state: { tools: [...tools], ...(channel ? { channel } : {}) },
    questions: {
      risk: {
        type: "choice",
        instructions: "Classifique o risco de executar estas ferramentas neste canal.",
        criteria: ["safe", "review", "block"],
      },
    },
  };
}
