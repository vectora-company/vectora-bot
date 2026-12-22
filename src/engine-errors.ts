// Classificação de erros de chat da Engine (EngineChatError/ChatErrorCode).
import type { ChatErrorCode } from "./engine-contract.js";

const CODES = new Set<string>([
  "invalid_request", "contract_version", "authentication", "quota", "rate_limited",
  "provider", "server", "overloaded", "capability", "fallback_exhausted",
  "connection", "timeout", "response_too_large", "protocol", "cancelled",
]);

/** Código estável do erro, venha ele da classe nativa ou de um fake. */
export function chatErrorCode(error: unknown): ChatErrorCode | undefined {
  if (!error || typeof error !== "object") return undefined;
  const code = (error as { code?: unknown }).code;
  return typeof code === "string" && CODES.has(code) ? code as ChatErrorCode : undefined;
}

/** Erros transitórios em que repetir a mesma chamada pode funcionar. */
export function isRetryableChatError(error: unknown): boolean {
  const code = chatErrorCode(error);
  return code === "rate_limited" || code === "overloaded" || code === "server" ||
    code === "connection" || code === "timeout" || code === "provider";
}

/** Mensagem ao usuário por categoria, sem vazar detalhe do provider. */
export function chatErrorMessage(error: unknown): string {
  switch (chatErrorCode(error)) {
    case "rate_limited":
      return "O provedor limitou as requisições (rate limit). Aguarde um pouco e envie novamente.";
    case "quota":
      return "A cota do provedor acabou. Verifique o plano/chave do modelo configurado.";
    case "authentication":
      return "O provedor recusou a autenticação. Verifique a chave do modelo configurado.";
    case "timeout":
      return "O provedor demorou demais para responder (timeout). Envie novamente.";
    case "cancelled":
      return "Turno cancelado.";
    case "overloaded":
    case "server":
    case "connection":
      return "O provedor está indisponível no momento. Envie novamente em instantes.";
    case "fallback_exhausted":
      return "Todos os provedores configurados falharam. Verifique os perfis de fallback.";
    case "capability":
      return "O modelo configurado não suporta o que foi pedido.";
    default:
      return "O provedor não respondeu. Envie uma nova mensagem para tentar novamente.";
  }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Retry com backoff curto só para categorias transitórias da Engine. */
export async function withChatRetry<T>(
  attempt: () => Promise<T>, options: { attempts?: number; delayMs?: number } = {},
): Promise<T> {
  const attempts = options.attempts ?? 3;
  let lastError: unknown;
  for (let index = 0; index < attempts; index++) {
    try {
      return await attempt();
    } catch (error) {
      lastError = error;
      if (!isRetryableChatError(error) || index === attempts - 1) throw error;
      await sleep((options.delayMs ?? 250) * (index + 1));
    }
  }
  throw lastError;
}
