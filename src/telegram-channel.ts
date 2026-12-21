// Adapter de canal do Telegram: long polling direto na instância do
// operador (sem relay nem webhook público), allowlist, aprovação por
// botões com token curto de uso único e entrega idempotente por
// deliveryId. Post/edit/remove/react e o teclado de aprovação foram
// adaptados do subconjunto correspondente de
// src/backend/messaging/telegram/telegram-driver.ts do OpenBot
// (Synthetify Labs); a deduplicação por update_id, de
// telegram-transport.ts. Ver NOTICE para proveniência e avisos.
import { randomBytes } from "node:crypto";
import { sessionKey, type ChannelAdapter, type ChannelApproval, type ChannelIdentity, type ChannelMessage } from "./channel.js";
import type { ApprovalRequest } from "./engine-contract.js";
import type { SessionStore } from "./session-store.js";
import { TelegramApiError, type SendMessageParams, type TelegramApi } from "./telegram-api.js";
import { TELEGRAM_TEXT_LIMIT, telegramChunks, telegramHtml, telegramPlainText } from "./telegram-render.js";
import {
  TELEGRAM_CALLBACK_PREFIXES,
  parseTelegramUpdate,
  telegramPlacement,
  type TelegramCallback,
  type TelegramInboundMessage,
} from "./telegram-updates.js";

export interface TelegramHandlers {
  receive(message: ChannelMessage): Promise<void>;
  approve(answer: ChannelApproval): Promise<void>;
}

export interface TelegramChannelOptions {
  api: TelegramApi;
  store: SessionStore;
  operator: string;
  botId: string;
  botUsername?: string;
  /** IDs numéricos de usuário autorizados a conversar e aprovar. */
  allowedUsers: readonly string[];
  /** Chats autorizados; vazio/ausente aceita qualquer chat de usuário autorizado. */
  allowedChats?: readonly string[];
  handlers?: TelegramHandlers;
  approvalTtlMs?: number;
  maxConcurrentTurns?: number;
  pollTimeoutSeconds?: number;
  now?: () => number;
  log?: (message: string) => void;
}

const APPROVAL_TTL_MS = 300_000;
const SEEN_UPDATES_KEPT = 2_000;

interface ApprovalRow {
  token: string;
  identity: string;
  turn_id: string;
  binding_digest: string;
  user_id: string;
  chat_id: string;
  message_id: number | null;
  text: string;
  expires_at: number;
  used_at: number | null;
}

export class TelegramChannel implements ChannelAdapter {
  private handlers: TelegramHandlers | undefined;
  private readonly allowedUsers: Set<string>;
  private readonly allowedChats: Set<string>;
  private readonly approvalTtlMs: number;
  private readonly maxConcurrent: number;
  private readonly pollTimeoutSeconds: number;
  private readonly now: () => number;
  private readonly log: (message: string) => void;
  /** Serializa por sessão; sessões distintas rodam em paralelo com teto. */
  private readonly chains = new Map<string, Promise<void>>();
  private readonly inFlight = new Set<Promise<void>>();

  constructor(private readonly options: TelegramChannelOptions) {
    if (!options.allowedUsers.length) throw new Error("Allowlist de usuários do Telegram vazia");
    this.handlers = options.handlers;
    this.allowedUsers = new Set(options.allowedUsers);
    this.allowedChats = new Set(options.allowedChats ?? []);
    this.approvalTtlMs = options.approvalTtlMs ?? APPROVAL_TTL_MS;
    this.maxConcurrent = options.maxConcurrentTurns ?? 4;
    this.pollTimeoutSeconds = options.pollTimeoutSeconds ?? 25;
    this.now = options.now ?? Date.now;
    this.log = options.log ?? ((message) => console.error(message));
    options.store.db.exec(`
      CREATE TABLE IF NOT EXISTS telegram_state (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS telegram_seen_updates (update_id INTEGER PRIMARY KEY);
      CREATE TABLE IF NOT EXISTS telegram_message_threads (
        chat_id TEXT NOT NULL, message_id INTEGER NOT NULL, thread_key TEXT NOT NULL,
        PRIMARY KEY(chat_id, message_id));
      CREATE TABLE IF NOT EXISTS telegram_last_inbound (
        session TEXT PRIMARY KEY, chat_id TEXT NOT NULL, message_id INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS telegram_approvals (
        token TEXT PRIMARY KEY, identity TEXT NOT NULL, turn_id TEXT NOT NULL,
        binding_digest TEXT NOT NULL, user_id TEXT NOT NULL, chat_id TEXT NOT NULL,
        message_id INTEGER, text TEXT NOT NULL, expires_at INTEGER NOT NULL, used_at INTEGER);
      CREATE TABLE IF NOT EXISTS telegram_deliveries (
        delivery_id TEXT NOT NULL, chunk_index INTEGER NOT NULL, chat_id TEXT NOT NULL,
        message_id INTEGER NOT NULL, PRIMARY KEY(delivery_id, chunk_index));`);
  }

  attach(handlers: TelegramHandlers): void {
    this.handlers = handlers;
  }

  identityFor(message: TelegramInboundMessage): ChannelIdentity {
    return {
      channel: "telegram",
      operator: this.options.operator,
      user: message.userId,
      thread: `${message.chatId}:${message.threadKey}`,
    };
  }

  private authorized(userId: string, chatId: string): boolean {
    return this.allowedUsers.has(userId) && (!this.allowedChats.size || this.allowedChats.has(chatId));
  }

  // ---- saída (ChannelAdapter) ----

  async send(identity: ChannelIdentity, text: string, deliveryId?: string): Promise<void> {
    const { chatId, messageThreadId } = telegramPlacement(identity.thread);
    const chunks = telegramChunks(text.trim() ? text : "(resposta vazia)");
    for (const [index, chunk] of chunks.entries()) {
      if (deliveryId && this.recordedDelivery(deliveryId, index)) continue;
      const messageId = await this.postChunk(identity, chatId, messageThreadId, chunk, index === 0);
      // Persistir cada parte antes da próxima: um retry do outbox
      // (at-least-once) não duplica o que já foi entregue.
      if (deliveryId) this.recordDelivery(deliveryId, index, chatId, messageId);
    }
  }

  async requestApproval(
    identity: ChannelIdentity,
    turnId: string,
    request: ApprovalRequest,
    argumentsValue: unknown,
  ): Promise<void> {
    const { chatId, messageThreadId } = telegramPlacement(identity.thread);
    // callback_data tem teto de 64 bytes: o botão carrega só um token
    // curto, expirável e de uso único; o vínculo fica no SQLite.
    const token = randomBytes(18).toString("base64url");
    const details = (JSON.stringify({ tool: request.tool_name, arguments: argumentsValue }, null, 2) ?? "")
      .replaceAll("```", "`` `");
    const text = `Aprovar a execução?\n\n\`\`\`\n${details.slice(0, 3_000)}\n\`\`\``;
    const db = this.options.store.db;
    db.prepare(
      "DELETE FROM telegram_approvals WHERE turn_id=? AND binding_digest=? AND used_at IS NULL",
    ).run(turnId, request.binding_digest);
    db.prepare(
      `INSERT INTO telegram_approvals(token,identity,turn_id,binding_digest,user_id,chat_id,text,expires_at)
       VALUES (?,?,?,?,?,?,?,?)`,
    ).run(token, JSON.stringify(identity), turnId, request.binding_digest, identity.user, chatId, text,
      this.now() + this.approvalTtlMs);
    const sent = await this.apiSend({
      chat_id: Number(chatId),
      text: telegramHtml(text),
      parse_mode: "HTML",
      link_preview_options: { is_disabled: true },
      ...(messageThreadId ? { message_thread_id: messageThreadId } : {}),
      reply_markup: {
        inline_keyboard: [[
          { text: "Aprovar", callback_data: `${TELEGRAM_CALLBACK_PREFIXES.accept}${token}` },
          { text: "Recusar", callback_data: `${TELEGRAM_CALLBACK_PREFIXES.decline}${token}` },
        ]],
      },
    }, text);
    db.prepare("UPDATE telegram_approvals SET message_id=? WHERE token=?").run(sent.message_id, token);
    this.rememberThread(chatId, sent.message_id, identity.thread);
  }

  /** Edita uma mensagem já enviada (ex.: retirar botões). */
  async edit(chatId: string, messageId: number, text: string): Promise<void> {
    try {
      await this.options.api.editMessageText({
        chat_id: Number(chatId), message_id: messageId, text: telegramHtml(text),
        parse_mode: "HTML", link_preview_options: { is_disabled: true },
      });
    } catch (error) {
      if (!(error instanceof TelegramApiError && error.code === 400 && /not modified/iu.test(error.message)))
        throw error;
    }
  }

  async remove(chatId: string, messageId: number): Promise<void> {
    await this.options.api.deleteMessage(Number(chatId), messageId);
  }

  async react(chatId: string, messageId: number, emoji: string | null): Promise<void> {
    await this.options.api.setMessageReaction(Number(chatId), messageId, emoji);
  }

  private async postChunk(
    identity: ChannelIdentity,
    chatId: string,
    messageThreadId: number | undefined,
    chunk: string,
    reply: boolean,
  ): Promise<number> {
    const last = reply ? this.lastInbound(sessionKey(identity), chatId) : null;
    const sent = await this.apiSend({
      chat_id: Number(chatId),
      text: "",
      link_preview_options: { is_disabled: true },
      ...(messageThreadId ? { message_thread_id: messageThreadId } : {}),
      ...(last ? { reply_parameters: { message_id: last, allow_sending_without_reply: true } } : {}),
    }, chunk);
    this.rememberThread(chatId, sent.message_id, identity.thread);
    return sent.message_id;
  }

  /** HTML quando cabe e parseia; texto puro (menções inertes) senão. */
  private async apiSend(base: SendMessageParams, markdown: string) {
    const html = telegramHtml(markdown);
    if (html.length <= TELEGRAM_TEXT_LIMIT) {
      try {
        return await this.options.api.sendMessage({ ...base, text: html, parse_mode: "HTML" });
      } catch (error) {
        if (!(error instanceof TelegramApiError && error.code === 400 && /parse entities/iu.test(error.message)))
          throw error;
      }
    }
    const plain = telegramPlainText(markdown);
    return this.options.api.sendMessage({ ...base, text: plain.slice(0, TELEGRAM_TEXT_LIMIT) });
  }

  // ---- entrada (long polling) ----

  async run(signal: AbortSignal): Promise<void> {
    let backoffMs = 1_000;
    while (!signal.aborted) {
      try {
        await this.pollOnce(signal);
        backoffMs = 1_000;
      } catch (error) {
        if (signal.aborted) break;
        if (error instanceof TelegramApiError && (error.code === 401 || error.code === 409)) throw error;
        this.log(`Telegram: polling falhou (${error instanceof Error ? error.message : "erro"}); nova tentativa em ${backoffMs}ms`);
        await sleep(backoffMs, signal);
        backoffMs = Math.min(backoffMs * 2, 30_000);
      }
    }
    await this.drain();
  }

  /** Uma rodada de getUpdates. Não espera o turno terminar: despacha com
   * teto de concorrência e serialização por sessão. Retorna quantos
   * updates novos foram reivindicados. */
  async pollOnce(signal?: AbortSignal): Promise<number> {
    if (!this.handlers) throw new Error("Telegram sem handlers anexados");
    const updates = await this.options.api.getUpdates(this.offset(), this.pollTimeoutSeconds, signal);
    let claimed = 0;
    for (const raw of updates) {
      const event = parseTelegramUpdate(raw, {
        botId: this.options.botId,
        ...(this.options.botUsername ? { botUsername: this.options.botUsername } : {}),
        threadOf: (chatId, messageId) => this.threadOf(chatId, messageId),
      });
      if (!event) continue;
      const updateId = event.type === "message" ? event.message.updateId
        : event.type === "callback" ? event.callback.updateId : event.updateId;
      // Claim antes do dispatch: offset e dedup persistem juntos, então
      // replay após reinício não reexecuta turno nem aprovação.
      if (!this.claimUpdate(updateId)) continue;
      claimed++;
      if (event.type === "message") this.dispatchMessage(event.message);
      else if (event.type === "callback") this.dispatchCallback(event.callback);
      if (this.inFlight.size >= this.maxConcurrent) await Promise.race(this.inFlight);
    }
    return claimed;
  }

  /** Espera os turnos despachados terminarem (encerramento e testes). */
  async drain(): Promise<void> {
    while (this.inFlight.size) await Promise.allSettled([...this.inFlight]);
  }

  private dispatchMessage(message: TelegramInboundMessage): void {
    if (!this.authorized(message.userId, message.chatId)) return;
    const identity = this.identityFor(message);
    const session = sessionKey(identity);
    this.rememberThread(message.chatId, message.messageId, identity.thread);
    this.options.store.db.prepare(
      `INSERT INTO telegram_last_inbound(session,chat_id,message_id) VALUES (?,?,?)
       ON CONFLICT(session) DO UPDATE SET chat_id=excluded.chat_id, message_id=excluded.message_id`,
    ).run(session, message.chatId, message.messageId);
    this.enqueue(session, async () => {
      await this.handlers!.receive({ ...identity, id: `${message.chatId}:${message.messageId}`, text: message.text });
    });
  }

  private dispatchCallback(callback: TelegramCallback): void {
    const row = this.options.store.db.prepare("SELECT * FROM telegram_approvals WHERE token=?")
      .get(callback.token) as ApprovalRow | undefined;
    const session = row ? sessionKey(JSON.parse(row.identity) as ChannelIdentity) : `telegram:${callback.chatId}`;
    this.enqueue(session, async () => {
      const answer = (text?: string) =>
        this.options.api.answerCallbackQuery(callback.callbackQueryId, text).catch(() => {});
      if (!row) return answer("Solicitação desconhecida ou já resolvida.");
      if (!this.authorized(callback.userId, callback.chatId) || callback.userId !== row.user_id)
        return answer("Você não pode responder a esta solicitação.");
      if (row.used_at !== null) return answer("Solicitação já resolvida.");
      if (row.expires_at <= this.now()) return answer("Solicitação expirada.");
      // Uso único atômico; se o host recusar por estado transitório, o
      // token volta a valer para o dono tentar de novo.
      const claim = this.options.store.db.prepare(
        "UPDATE telegram_approvals SET used_at=? WHERE token=? AND used_at IS NULL AND expires_at>?",
      ).run(this.now(), callback.token, this.now());
      if (!claim.changes) return answer("Solicitação já resolvida.");
      const identity = JSON.parse(row.identity) as ChannelIdentity;
      try {
        await this.handlers!.approve({
          ...identity, turnId: row.turn_id, bindingDigest: row.binding_digest,
          approved: callback.decision === "accept",
        });
      } catch (error) {
        this.options.store.db.prepare("UPDATE telegram_approvals SET used_at=NULL WHERE token=?").run(callback.token);
        this.log(`Telegram: aprovação falhou (${error instanceof Error ? error.message : "erro"})`);
        return answer("Não foi possível aplicar agora; tente de novo.");
      }
      await answer(callback.decision === "accept" ? "Aprovado." : "Recusado.");
      if (row.message_id !== null) {
        const verdict = callback.decision === "accept" ? "✅ Aprovado." : "🚫 Recusado.";
        await this.edit(row.chat_id, row.message_id, `${row.text}\n\n${verdict}`).catch(() => {});
      }
    });
  }

  private enqueue(session: string, task: () => Promise<void>): void {
    const previous = this.chains.get(session) ?? Promise.resolve();
    const run = previous.then(task).catch((error: unknown) => {
      this.log(`Telegram: turno falhou (${error instanceof Error ? error.message : "erro"})`);
    });
    this.chains.set(session, run);
    this.inFlight.add(run);
    void run.finally(() => {
      this.inFlight.delete(run);
      if (this.chains.get(session) === run) this.chains.delete(session);
    });
  }

  // ---- estado persistido ----

  private offset(): number | undefined {
    const row = this.options.store.db.prepare("SELECT value FROM telegram_state WHERE key='offset'").get();
    return row ? Number(row.value) : undefined;
  }

  private claimUpdate(updateId: number): boolean {
    const db = this.options.store.db;
    db.exec("BEGIN IMMEDIATE");
    try {
      const inserted = db.prepare("INSERT OR IGNORE INTO telegram_seen_updates(update_id) VALUES (?)").run(updateId);
      const current = this.offset() ?? 0;
      if (updateId + 1 > current)
        db.prepare("INSERT INTO telegram_state(key,value) VALUES ('offset',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value")
          .run(String(updateId + 1));
      db.prepare(
        `DELETE FROM telegram_seen_updates WHERE update_id NOT IN
         (SELECT update_id FROM telegram_seen_updates ORDER BY update_id DESC LIMIT ?)`,
      ).run(SEEN_UPDATES_KEPT);
      db.exec("COMMIT");
      return inserted.changes > 0;
    } catch (error) {
      try { db.exec("ROLLBACK"); } catch { /* já revertido */ }
      throw error;
    }
  }

  private threadOf(chatId: string, messageId: number): string | undefined {
    const row = this.options.store.db.prepare(
      "SELECT thread_key FROM telegram_message_threads WHERE chat_id=? AND message_id=?",
    ).get(chatId, messageId);
    if (!row) return undefined;
    const thread = String(row.thread_key);
    const separator = thread.indexOf(":");
    return separator >= 0 ? thread.slice(separator + 1) : thread;
  }

  private rememberThread(chatId: string, messageId: number, thread: string): void {
    this.options.store.db.prepare(
      `INSERT INTO telegram_message_threads(chat_id,message_id,thread_key) VALUES (?,?,?)
       ON CONFLICT(chat_id,message_id) DO UPDATE SET thread_key=excluded.thread_key`,
    ).run(chatId, messageId, thread);
  }

  private lastInbound(session: string, chatId: string): number | null {
    const row = this.options.store.db.prepare(
      "SELECT message_id FROM telegram_last_inbound WHERE session=? AND chat_id=?",
    ).get(session, chatId);
    return row ? Number(row.message_id) : null;
  }

  private recordedDelivery(deliveryId: string, chunkIndex: number): boolean {
    return Boolean(this.options.store.db.prepare(
      "SELECT 1 FROM telegram_deliveries WHERE delivery_id=? AND chunk_index=?",
    ).get(deliveryId, chunkIndex));
  }

  private recordDelivery(deliveryId: string, chunkIndex: number, chatId: string, messageId: number): void {
    this.options.store.db.prepare(
      "INSERT OR IGNORE INTO telegram_deliveries(delivery_id,chunk_index,chat_id,message_id) VALUES (?,?,?,?)",
    ).run(deliveryId, chunkIndex, chatId, messageId);
  }
}


function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener("abort", () => { clearTimeout(timer); resolve(); }, { once: true });
  });
}
