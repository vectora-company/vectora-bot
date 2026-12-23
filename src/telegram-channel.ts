// Adapter de canal do Telegram: long polling direto na instância do
// operador (sem relay nem webhook público), allowlist, aprovação por
// botões com token curto de uso único e entrega idempotente por
// deliveryId. Post/edit/remove/react e o teclado de aprovação foram
// adaptados do subconjunto correspondente de
// src/backend/messaging/telegram/telegram-driver.ts do OpenBot
// (Synthetify Labs); a deduplicação por update_id, de
// telegram-transport.ts. Ver NOTICE para proveniência e avisos.
import { randomBytes } from "node:crypto";
import { deleteInboxRow, dueInboxRows, ensureInboxColumns, failInboxRow, resetInboxBackoff, startInboxRetry } from "./inbox.js";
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
  onHealth?: (state: import("./panel-health.js").ConnectionState) => void;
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
  private allowedUsers: Set<string>;
  private allowedChats: Set<string>;
  private readonly approvalTtlMs: number;
  private readonly maxConcurrent: number;
  private readonly pollTimeoutSeconds: number;
  private readonly now: () => number;
  private readonly log: (message: string) => void;
  /** Serializa por sessão; sessões distintas rodam em paralelo com teto. */
  private readonly chains = new Map<string, Promise<void>>();
  private readonly inFlight = new Set<Promise<void>>();
  private readonly dispatching = new Set<number>();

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
        message_id INTEGER NOT NULL, PRIMARY KEY(delivery_id, chunk_index));
      CREATE TABLE IF NOT EXISTS telegram_inbox (
        update_id INTEGER PRIMARY KEY, event TEXT NOT NULL, created_at INTEGER NOT NULL);`);
    ensureInboxColumns(options.store.db, "telegram_inbox");
    resetInboxBackoff(options.store.db, "telegram_inbox");
    this.prune();
  }

  setAllowedUsers(users: readonly string[], chats?: readonly string[]): void {
    if (!users.length) throw new Error("Allowlist de usuários do Telegram vazia");
    this.allowedUsers = new Set(users);
    if (chats) this.allowedChats = new Set(chats);
  }
  private stopInboxRetry: (() => void) | undefined;
  attach(handlers: TelegramHandlers): void {
    this.handlers = handlers;
    this.stopInboxRetry ??= startInboxRetry(() => this.dispatchPending());
  }

  identityFor(message: TelegramInboundMessage): ChannelIdentity {
    return {
      channel: "telegram",
      operator: this.options.operator,
      user: message.userId,
      thread: `${message.chatId}:${message.threadKey}`,
    };
  }

  /** Identidade persistida ainda autorizada pela allowlist atual (resume). */
  isAuthorizedIdentity(identity: ChannelIdentity): boolean {
    return this.authorized(identity.user, telegramPlacement(identity.thread).chatId);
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
    // Sem truncamento cego: os argumentos inteiros vão em chunks e os
    // botões só aparecem no último, depois de tudo que será aprovado.
    const text = `Aprovar a execução?\n\n\`\`\`\n${details}\n\`\`\``;
    const chunks = telegramChunks(text);
    // Detalhe de aprovação não cai em grupo qualquer: sem allowlist de
    // chats explícita cobrindo este grupo, a solicitação vai para a DM
    // de quem pediu. Grupo explicitamente autorizado recebe no grupo.
    const isGroup = chatId.startsWith("-");
    const destinationChatId = isGroup && !this.allowedChats.has(chatId) ? identity.user : chatId;
    const destinationThreadId = destinationChatId === chatId ? messageThreadId : undefined;
    const db = this.options.store.db;
    db.prepare(
      "DELETE FROM telegram_approvals WHERE turn_id=? AND binding_digest=? AND used_at IS NULL",
    ).run(turnId, request.binding_digest);
    db.prepare(
      `INSERT INTO telegram_approvals(token,identity,turn_id,binding_digest,user_id,chat_id,text,expires_at)
       VALUES (?,?,?,?,?,?,?,?)`,
    ).run(token, JSON.stringify(identity), turnId, request.binding_digest, identity.user,
      destinationChatId, chunks.at(-1)!, this.now() + this.approvalTtlMs);
    let sent: { message_id: number } | undefined;
    for (const [index, chunk] of chunks.entries()) {
      const last = index === chunks.length - 1;
      sent = await this.apiSend({
        chat_id: Number(destinationChatId),
        text: telegramHtml(chunk),
        parse_mode: "HTML",
        link_preview_options: { is_disabled: true },
        ...(destinationThreadId ? { message_thread_id: destinationThreadId } : {}),
        ...(last ? { reply_markup: {
          inline_keyboard: [[
            { text: "Aprovar", callback_data: `${TELEGRAM_CALLBACK_PREFIXES.accept}${token}` },
            { text: "Recusar", callback_data: `${TELEGRAM_CALLBACK_PREFIXES.decline}${token}` },
          ]],
        } } : {}),
      }, chunk);
      this.rememberThread(destinationChatId, sent.message_id, identity.thread);
    }
    db.prepare("UPDATE telegram_approvals SET message_id=? WHERE token=?").run(sent!.message_id, token);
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
        this.options.onHealth?.("connected");
        backoffMs = 1_000;
      } catch (error) {
        if (signal.aborted) break;
        if (error instanceof TelegramApiError && (error.code === 401 || error.code === 409)) throw error;
        this.options.onHealth?.("reconnecting");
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
    // Replay primeiro: update gravado na inbox e não concluído (crash,
    // restart ou falha do host) é redespachado antes de buscar novos.
    this.dispatchPending();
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
      // Inbox durável antes do offset: claim, evento e offset persistem
      // na mesma transação; o dispatch só acontece depois, a partir da
      // inbox. Crash entre claim e dispatch não perde a mensagem.
      const payload = event.type === "ignored" ? undefined : JSON.stringify(event);
      if (!this.claimUpdate(updateId, payload)) continue;
      claimed++;
      if (this.inFlight.size >= this.maxConcurrent) await Promise.race(this.inFlight);
    }
    this.dispatchPending();
    return claimed;
  }

  /** Despacha updates pendentes da inbox; concluir remove a linha,
   * falhar mantém para replay na próxima rodada ou no restart. */
  private dispatchPending(): void {
    if (!this.handlers) return;
    const db = this.options.store.db;
    for (const row of dueInboxRows(db, "telegram_inbox", "update_id", this.now(), 1000)) {
      const updateId = Number(row.key);
      if (this.dispatching.has(updateId)) continue;
      // Teto de concorrência também no replay da inbox.
      if (this.inFlight.size >= this.maxConcurrent) break;
      let event: { type: "message"; message: TelegramInboundMessage }
        | { type: "callback"; callback: TelegramCallback };
      try {
        event = JSON.parse(row.event) as typeof event;
      } catch (error) {
        if (failInboxRow(db, "telegram_inbox", "update_id", updateId, this.now(), error))
          this.log(`Telegram: update ${updateId} foi para a dead-letter da inbox`);
        continue;
      }
      this.dispatching.add(updateId);
      const task = event.type === "message"
        ? this.dispatchMessage(event.message)
        : this.dispatchCallback(event.callback);
      void task.then(
        () => deleteInboxRow(db, "telegram_inbox", "update_id", updateId),
        (error: unknown) => {
          if (failInboxRow(db, "telegram_inbox", "update_id", updateId, this.now(), error))
            this.log(`Telegram: update ${updateId} foi para a dead-letter da inbox`);
          else this.log(`Telegram: update ${updateId} segue na inbox para replay (${error instanceof Error ? error.message : "erro"})`);
        },
      ).finally(() => this.dispatching.delete(updateId));
    }
  }

  /** Espera os turnos despachados terminarem (encerramento e testes). */
  async drain(): Promise<void> {
    this.stopInboxRetry?.();
    this.stopInboxRetry = undefined;
    while (this.inFlight.size) await Promise.allSettled([...this.inFlight]);
  }

  private dispatchMessage(message: TelegramInboundMessage): Promise<void> {
    if (!this.authorized(message.userId, message.chatId)) return Promise.resolve();
    const identity = this.identityFor(message);
    const session = sessionKey(identity);
    this.rememberThread(message.chatId, message.messageId, identity.thread);
    this.options.store.db.prepare(
      `INSERT INTO telegram_last_inbound(session,chat_id,message_id) VALUES (?,?,?)
       ON CONFLICT(session) DO UPDATE SET chat_id=excluded.chat_id, message_id=excluded.message_id`,
    ).run(session, message.chatId, message.messageId);
    return this.enqueue(session, async () => {
      let audio: { bytes: Uint8Array; mimeType: string; name?: string } | undefined;
      if (message.audioFile) {
        if (!this.options.api.downloadFile)
          throw new Error("Download de áudio do Telegram indisponível");
        audio = {
          bytes: await this.options.api.downloadFile(message.audioFile.fileId),
          mimeType: message.audioFile.mimeType,
          ...(message.audioFile.fileName ? { name: message.audioFile.fileName } : {}),
        };
      }
      await this.handlers!.receive({
        ...identity, id: `${message.chatId}:${message.messageId}`, text: message.text,
        ...(audio ? { audio } : {}),
      });
    });
  }

  private dispatchCallback(callback: TelegramCallback): Promise<void> {
    const row = this.options.store.db.prepare("SELECT * FROM telegram_approvals WHERE token=?")
      .get(callback.token) as ApprovalRow | undefined;
    const session = row ? sessionKey(JSON.parse(row.identity) as ChannelIdentity) : `telegram:${callback.chatId}`;
    return this.enqueue(session, async () => {
      const answer = (text?: string) =>
        this.options.api.answerCallbackQuery(callback.callbackQueryId, text).catch(() => {});
      if (!row) return answer("Solicitação desconhecida ou já resolvida.");
      // A solicitação pode ter ido para a DM (chat = usuário) mesmo com
      // allowlist de chats restrita ao grupo: quem autoriza é o token de
      // uso único + o usuário dono, no chat de destino registrado.
      const inDestination = callback.chatId === row.chat_id;
      if (!this.allowedUsers.has(callback.userId) || callback.userId !== row.user_id ||
          (!inDestination && !this.authorized(callback.userId, callback.chatId)))
        return answer("Você não pode responder a esta solicitação.");
      if (row.used_at !== null) return answer("Solicitação já resolvida.");
      if (row.expires_at <= this.now()) return answer("Solicitação expirada.");
      // Uso único atômico e definitivo: se o host falhar, o token não
      // volta a valer; uma nova solicitação gera um token novo.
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
        this.log(`Telegram: aprovação falhou (${error instanceof Error ? error.message : "erro"})`);
        return answer("Não foi possível aplicar; solicite uma nova aprovação.");
      }
      await answer(callback.decision === "accept" ? "Aprovado." : "Recusado.");
      if (row.message_id !== null) {
        const verdict = callback.decision === "accept" ? "✅ Aprovado." : "🚫 Recusado.";
        await this.edit(row.chat_id, row.message_id, `${row.text}\n\n${verdict}`).catch(() => {});
      }
    });
  }

  private enqueue(session: string, task: () => Promise<void>): Promise<void> {
    const previous = this.chains.get(session) ?? Promise.resolve();
    const run = previous.catch(() => {}).then(task);
    this.chains.set(session, run);
    this.inFlight.add(run);
    void run.catch((error: unknown) => {
      this.log(`Telegram: turno falhou (${error instanceof Error ? error.message : "erro"})`);
    }).finally(() => {
      this.inFlight.delete(run);
      if (this.chains.get(session) === run) this.chains.delete(session);
    });
    return run;
  }

  // ---- estado persistido ----

  private offset(): number | undefined {
    const row = this.options.store.db.prepare("SELECT value FROM telegram_state WHERE key='offset'").get();
    return row ? Number(row.value) : undefined;
  }

  private claimUpdate(updateId: number, payload?: string): boolean {
    const db = this.options.store.db;
    db.exec("BEGIN IMMEDIATE");
    try {
      const inserted = db.prepare("INSERT OR IGNORE INTO telegram_seen_updates(update_id) VALUES (?)").run(updateId);
      if (inserted.changes > 0 && payload)
        db.prepare("INSERT OR IGNORE INTO telegram_inbox(update_id,event,created_at) VALUES (?,?,?)")
          .run(updateId, payload, this.now());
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

  /** Teto e poda das tabelas auxiliares; inbox pendente nunca é podada. */
  private prune(): void {
    const db = this.options.store.db;
    const cutoff = this.now() - 86_400_000;
    db.prepare("DELETE FROM telegram_approvals WHERE expires_at<?").run(cutoff);
    db.prepare(
      `DELETE FROM telegram_deliveries WHERE rowid NOT IN
       (SELECT rowid FROM telegram_deliveries ORDER BY rowid DESC LIMIT 2000)`,
    ).run();
    db.prepare(
      `DELETE FROM telegram_message_threads WHERE rowid NOT IN
       (SELECT rowid FROM telegram_message_threads ORDER BY rowid DESC LIMIT 5000)`,
    ).run();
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
