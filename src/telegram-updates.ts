// Parser de updates do Telegram adaptado de
// src/backend/messaging/telegram/telegram-updates.ts do OpenBot
// (Synthetify Labs), reduzido ao contrato do host: mensagem de texto ou
// legenda, menção/reply/DM, threadKey, placement e prefixos de callback.
// Sem chats/connect/orchestrator nem tipos do bootstrap. Ver NOTICE.

export const TELEGRAM_CALLBACK_PREFIXES = { accept: "a:", decline: "d:" } as const;
export const TELEGRAM_DIRECT_THREAD = "dm";

const START_COMMAND = /^\/start(?:@[A-Za-z0-9_]{1,64})?(?:\s+\S+)?\s*$/u;

type Record_ = Record<string, unknown>;
const isRecord = (value: unknown): value is Record_ =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const isNumber = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
const isString = (value: unknown): value is string => typeof value === "string";

export interface TelegramInboundMessage {
  updateId: number;
  chatId: string;
  chatType: string;
  messageId: number;
  userId: string;
  text: string;
  threadKey: string;
  isDirect: boolean;
  audioFile?: { fileId: string; mimeType: string; fileName?: string };
}

export interface TelegramCallback {
  updateId: number;
  callbackQueryId: string;
  chatId: string;
  messageId: number;
  userId: string;
  threadKey: string;
  decision: "accept" | "decline";
  token: string;
}

export type TelegramUpdateEvent =
  | { type: "message"; message: TelegramInboundMessage }
  | { type: "callback"; callback: TelegramCallback }
  | { type: "ignored"; updateId: number };

export interface TelegramParseContext {
  botId: string;
  botUsername?: string;
  /** Thread conhecida de uma mensagem anterior do chat (reply chains). */
  threadOf?: (chatId: string, messageId: number) => string | undefined;
}

export function parseTelegramUpdate(update: unknown, context: TelegramParseContext): TelegramUpdateEvent | null {
  if (!isRecord(update) || !isNumber(update.update_id)) return null;
  const updateId = update.update_id;
  if (isRecord(update.callback_query)) return callbackEvent(updateId, update.callback_query, context);
  if (isRecord(update.message)) return messageEvent(updateId, update.message, context);
  return { type: "ignored", updateId };
}

function messageEvent(updateId: number, message: Record_, context: TelegramParseContext): TelegramUpdateEvent {
  const ignored = { type: "ignored", updateId } as const;
  const chat = message.chat;
  const from = message.from;
  if (!isRecord(chat) || !isNumber(chat.id) || !isRecord(from) || !isNumber(from.id)) return ignored;
  if (!isNumber(message.message_id) || from.is_bot === true) return ignored;
  const chatId = String(chat.id);
  const chatType = isString(chat.type) ? chat.type : "";
  const isDirect = chatType === "private";
  const rawText = isString(message.text) ? message.text : isString(message.caption) ? message.caption : "";
  const voice = isRecord(message.voice) ? message.voice : null;
  const audio = isRecord(message.audio) ? message.audio : null;
  const audioFile = voice && isString(voice.file_id)
    ? { fileId: voice.file_id, mimeType: isString(voice.mime_type) ? voice.mime_type : "audio/ogg" }
    : audio && isString(audio.file_id)
      ? { fileId: audio.file_id,
          mimeType: isString(audio.mime_type) ? audio.mime_type : "audio/mpeg",
          ...(isString(audio.file_name) ? { fileName: audio.file_name } : {}) }
      : undefined;
  if ((!rawText.trim() && !audioFile) || START_COMMAND.test(rawText.trim())) return ignored;
  const entities = Array.isArray(message.entities)
    ? message.entities
    : Array.isArray(message.caption_entities)
      ? message.caption_entities
      : [];
  const { text, mentioned } = withoutMention(rawText, entities, context);
  const reply = isRecord(message.reply_to_message) ? message.reply_to_message : null;
  const replyFrom = reply && isRecord(reply.from) ? reply.from : null;
  const replyToBot = replyFrom !== null && String(replyFrom.id) === context.botId;
  // Em grupo o Bot só entra quando chamado: menção ou reply a ele.
  // DM sempre entra. Isso também casa com o privacy mode padrão.
  if (!isDirect && !mentioned && !replyToBot) return ignored;
  if (!text && !audioFile) return ignored;
  return {
    type: "message",
    message: {
      updateId,
      chatId,
      chatType,
      messageId: message.message_id,
      userId: String(from.id),
      text,
      threadKey: threadKeyOf(message, chatId, context),
      isDirect,
      ...(audioFile ? { audioFile } : {}),
    },
  };
}

function callbackEvent(updateId: number, query: Record_, context: TelegramParseContext): TelegramUpdateEvent {
  const ignored = { type: "ignored", updateId } as const;
  const from = query.from;
  const message = query.message;
  if (!isString(query.id) || !isRecord(from) || !isNumber(from.id)) return ignored;
  if (!isRecord(message) || !isNumber(message.message_id) || !isRecord(message.chat) || !isNumber(message.chat.id))
    return ignored;
  if (!isString(query.data)) return ignored;
  const chatId = String(message.chat.id);
  for (const [decision, prefix] of [
    ["accept", TELEGRAM_CALLBACK_PREFIXES.accept],
    ["decline", TELEGRAM_CALLBACK_PREFIXES.decline],
  ] as const) {
    if (query.data.startsWith(prefix) && query.data.length > prefix.length) {
      return {
        type: "callback",
        callback: {
          updateId,
          callbackQueryId: query.id,
          chatId,
          messageId: message.message_id,
          userId: String(from.id),
          threadKey: threadKeyOf(message, chatId, context),
          decision,
          token: query.data.slice(prefix.length),
        },
      };
    }
  }
  return ignored;
}

function threadKeyOf(message: Record_, chatId: string, context: TelegramParseContext): string {
  const chat = isRecord(message.chat) ? message.chat : {};
  if (chat.type === "private") return TELEGRAM_DIRECT_THREAD;
  const threadId = isNumber(message.message_thread_id) ? message.message_thread_id : null;
  if (chat.is_forum === true) return `t${message.is_topic_message === true && threadId ? threadId : 0}`;
  if (threadId) return String(threadId);
  const reply = isRecord(message.reply_to_message) ? message.reply_to_message : null;
  if (reply && isNumber(reply.message_id))
    return context.threadOf?.(chatId, reply.message_id) ?? String(reply.message_id);
  // Mensagem nova em grupo abre a própria thread; replies a ela (e às
  // respostas do Bot registradas) continuam na mesma sessão.
  return isNumber(message.message_id) ? String(message.message_id) : TELEGRAM_DIRECT_THREAD;
}

/** Placement de saída a partir da thread da identidade (`chatId:threadKey`). */
export function telegramPlacement(thread: string): { chatId: string; messageThreadId?: number } {
  const separator = thread.indexOf(":");
  const chatId = separator >= 0 ? thread.slice(0, separator) : thread;
  const threadKey = separator >= 0 ? thread.slice(separator + 1) : TELEGRAM_DIRECT_THREAD;
  const topic = threadKey.startsWith("t") ? Number(threadKey.slice(1)) : 0;
  return {
    chatId,
    ...(Number.isSafeInteger(topic) && topic > 0 ? { messageThreadId: topic } : {}),
  };
}

function withoutMention(
  text: string,
  entities: unknown[],
  context: TelegramParseContext,
): { text: string; mentioned: boolean } {
  const handle = context.botUsername ? `@${context.botUsername.toLowerCase()}` : null;
  const cuts: { offset: number; length: number }[] = [];
  for (const entity of entities) {
    if (!isRecord(entity) || !isNumber(entity.offset) || !isNumber(entity.length)) continue;
    const { offset, length } = entity;
    // Offsets de entity do Telegram são em unidades UTF-16, como slice.
    const part = text.slice(offset, offset + length).toLowerCase();
    if (entity.type === "mention" && handle !== null && part === handle) cuts.push({ offset, length });
    else if (entity.type === "text_mention" && isRecord(entity.user) && String(entity.user.id) === context.botId)
      cuts.push({ offset, length });
    else if (entity.type === "bot_command" && handle !== null && part.endsWith(handle))
      cuts.push({ offset: offset + length - handle.length, length: handle.length });
  }
  // Menção digitada sem entity (ex.: privacy mode desligado) também chama.
  if (!cuts.length && handle !== null) {
    const match = new RegExp(`(^|\\s)(${escapeRegExp(handle)})(?=\\s|$|[.,!?;:])`, "iu").exec(text);
    if (match) cuts.push({ offset: match.index + (match[1]?.length ?? 0), length: handle.length });
  }
  let result = text;
  for (const { offset, length } of cuts.sort((a, b) => b.offset - a.offset))
    result = result.slice(0, offset) + result.slice(offset + length);
  return { text: result.trim(), mentioned: cuts.length > 0 };
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
}
