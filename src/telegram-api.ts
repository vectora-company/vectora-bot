// Cliente mínimo da Bot API do Telegram sobre o fetch nativo, sem
// dependência nova. O comportamento de retry em 429 (respeitar
// retry_after, com teto) foi adaptado do driver de Telegram do OpenBot
// (Synthetify Labs); ver NOTICE para proveniência e avisos.

export interface TelegramUser {
  id: number;
  is_bot: boolean;
  first_name?: string;
  username?: string;
}

export interface TelegramSentMessage {
  message_id: number;
  chat: { id: number; type?: string };
}

export interface TelegramInlineKeyboard {
  inline_keyboard: { text: string; callback_data: string }[][];
}

export interface SendMessageParams {
  chat_id: number;
  text: string;
  parse_mode?: "HTML";
  link_preview_options?: { is_disabled: boolean };
  message_thread_id?: number;
  reply_parameters?: { message_id: number; allow_sending_without_reply: boolean };
  reply_markup?: TelegramInlineKeyboard;
}

export interface EditMessageTextParams {
  chat_id: number;
  message_id: number;
  text: string;
  parse_mode?: "HTML";
  link_preview_options?: { is_disabled: boolean };
  reply_markup?: TelegramInlineKeyboard;
}

/** Fronteira externa do canal; testes injetam um fake local. */
export interface TelegramApi {
  getMe(signal?: AbortSignal): Promise<TelegramUser>;
  getUpdates(offset: number | undefined, timeoutSeconds: number, signal?: AbortSignal): Promise<unknown[]>;
  sendMessage(params: SendMessageParams): Promise<TelegramSentMessage>;
  editMessageText(params: EditMessageTextParams): Promise<void>;
  deleteMessage(chatId: number, messageId: number): Promise<void>;
  setMessageReaction(chatId: number, messageId: number, emoji: string | null): Promise<void>;
  answerCallbackQuery(callbackQueryId: string, text?: string): Promise<void>;
  downloadFile?(fileId: string): Promise<Uint8Array>;
}

export class TelegramApiError extends Error {
  constructor(
    readonly code: number,
    description: string,
    readonly retryAfterSeconds?: number,
  ) {
    super(`Telegram respondeu ${code}: ${description}`);
    this.name = "TelegramApiError";
  }
}

const RATE_LIMIT_RETRIES = 3;
const RATE_LIMIT_WAIT_LIMIT_S = 60;

export interface HttpTelegramApiOptions {
  baseUrl?: string;
  fetchFn?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  maxRateLimitRetries?: number;
}

export class HttpTelegramApi implements TelegramApi {
  private readonly baseUrl: string;
  private readonly fetchFn: typeof fetch;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly maxRetries: number;

  constructor(
    private readonly token: string,
    options: HttpTelegramApiOptions = {},
  ) {
    if (!token.trim()) throw new Error("Token do Telegram ausente");
    this.baseUrl = (options.baseUrl ?? "https://api.telegram.org").replace(/\/+$/u, "");
    this.fetchFn = options.fetchFn ?? fetch;
    this.sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    this.maxRetries = options.maxRateLimitRetries ?? RATE_LIMIT_RETRIES;
  }

  async getMe(signal?: AbortSignal): Promise<TelegramUser> {
    const result = await this.call("getMe", {}, signal);
    if (!isRecord(result) || typeof result.id !== "number" || typeof result.is_bot !== "boolean")
      throw new TelegramApiError(0, "resposta inválida em getMe");
    return result as unknown as TelegramUser;
  }

  async getUpdates(offset: number | undefined, timeoutSeconds: number, signal?: AbortSignal): Promise<unknown[]> {
    const result = await this.call(
      "getUpdates",
      {
        ...(offset !== undefined ? { offset } : {}),
        timeout: timeoutSeconds,
        limit: 100,
        allowed_updates: ["message", "callback_query"],
      },
      signal,
      (timeoutSeconds + 15) * 1000,
    );
    if (!Array.isArray(result)) throw new TelegramApiError(0, "resposta inválida em getUpdates");
    return result;
  }

  async sendMessage(params: SendMessageParams): Promise<TelegramSentMessage> {
    const result = await this.call("sendMessage", params);
    if (!isRecord(result) || typeof result.message_id !== "number" || !isRecord(result.chat))
      throw new TelegramApiError(0, "resposta inválida em sendMessage");
    return result as unknown as TelegramSentMessage;
  }

  async editMessageText(params: EditMessageTextParams): Promise<void> {
    await this.call("editMessageText", params);
  }

  async deleteMessage(chatId: number, messageId: number): Promise<void> {
    await this.call("deleteMessage", { chat_id: chatId, message_id: messageId });
  }

  async setMessageReaction(chatId: number, messageId: number, emoji: string | null): Promise<void> {
    await this.call("setMessageReaction", {
      chat_id: chatId,
      message_id: messageId,
      reaction: emoji ? [{ type: "emoji", emoji }] : [],
    });
  }

  async downloadFile(fileId: string): Promise<Uint8Array> {
    const result = await this.call("getFile", { file_id: fileId });
    if (!isRecord(result) || typeof result.file_path !== "string")
      throw new TelegramApiError(0, "resposta inválida em getFile");
    if (typeof result.file_size === "number" && result.file_size > 25 * 1024 * 1024)
      throw new TelegramApiError(0, "arquivo de áudio grande demais");
    let response: Response;
    try {
      response = await this.fetchFn(
        `${this.baseUrl}/file/bot${this.token}/${result.file_path}`,
        { signal: AbortSignal.timeout(60_000) });
    } catch {
      throw new TelegramApiError(0, "falha de rede ao baixar arquivo");
    }
    if (!response.ok || !response.body)
      throw new TelegramApiError(response.status, "download de arquivo falhou");
    const chunks: Uint8Array[] = [];
    let size = 0;
    const reader = response.body.getReader();
    try {
      for (;;) {
        const part = await reader.read();
        if (part.done) break;
        size += part.value.byteLength;
        if (size > 25 * 1024 * 1024) {
          await reader.cancel();
          throw new TelegramApiError(0, "arquivo de áudio grande demais");
        }
        chunks.push(part.value);
      }
    } finally { reader.releaseLock(); }
    return Buffer.concat(chunks);
  }

  async answerCallbackQuery(callbackQueryId: string, text?: string): Promise<void> {
    await this.call("answerCallbackQuery", {
      callback_query_id: callbackQueryId,
      ...(text ? { text: text.slice(0, 200) } : {}),
    });
  }

  private async call(
    method: string,
    params: object,
    signal?: AbortSignal,
    timeoutMs = 30_000,
  ): Promise<unknown> {
    for (let attempt = 0; ; attempt++) {
      let response: Response;
      try {
        const timeout = AbortSignal.timeout(timeoutMs);
        response = await this.fetchFn(`${this.baseUrl}/bot${this.token}/${method}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(params),
          signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
        });
      } catch (error) {
        // Nunca propagar a URL (contém o token) em mensagens de erro.
        if (signal?.aborted) throw error;
        throw new TelegramApiError(0, `falha de rede em ${method}`);
      }
      let body: unknown;
      try {
        body = await response.json();
      } catch {
        throw new TelegramApiError(response.status, `resposta não-JSON em ${method}`);
      }
      if (isRecord(body) && body.ok === true) return body.result;
      const code = isRecord(body) && typeof body.error_code === "number" ? body.error_code : response.status;
      const description =
        isRecord(body) && typeof body.description === "string" ? body.description : "erro desconhecido";
      const retryAfter =
        isRecord(body) && isRecord(body.parameters) && typeof body.parameters.retry_after === "number"
          ? body.parameters.retry_after
          : undefined;
      if (code === 429 && attempt < this.maxRetries) {
        const waitS = Math.min(Math.max(retryAfter ?? 1, 1), RATE_LIMIT_WAIT_LIMIT_S);
        await this.sleep(waitS * 1000);
        continue;
      }
      throw new TelegramApiError(code, description, retryAfter);
    }
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
