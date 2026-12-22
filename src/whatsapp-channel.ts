// WhatsApp direto do operador: sessão pareada local, sem relay.
// A fronteira abaixo é o subconjunto estrutural da Baileys usado pelo Bot;
// testes injetam um socket falso e nenhum token/sessão sai da instância.
import { randomBytes } from "node:crypto";
import { deleteInboxRow, dueInboxRows, ensureInboxColumns, failInboxRow, resetInboxBackoff, startInboxRetry } from "./inbox.js";
import { sessionKey, type ChannelAdapter, type ChannelApproval, type ChannelIdentity, type ChannelMessage } from "./channel.js";
import type { ApprovalRequest } from "./engine-contract.js";
import type { SessionStore } from "./session-store.js";
import { textChunks } from "./channel-text.js";

export interface WhatsAppMessageKey {
  id?: string | null;
  remoteJid?: string | null;
  participant?: string | null;
  fromMe?: boolean | null;
}
export interface WhatsAppInbound {
  key: WhatsAppMessageKey;
  message?: {
    conversation?: string | null;
    extendedTextMessage?: {
      text?: string | null;
      contextInfo?: {
        mentionedJid?: string[] | null;
        participant?: string | null;
        stanzaId?: string | null;
      } | null;
    } | null;
    imageMessage?: { caption?: string | null } | null;
    videoMessage?: { caption?: string | null } | null;
    documentMessage?: { caption?: string | null } | null;
    audioMessage?: { mimetype?: string | null; ptt?: boolean | null } | null;
  } | null;
  pushName?: string | null;
  messageTimestamp?: number | { toNumber(): number } | null;
}
export interface WhatsAppSocket {
  user?: { id?: string; name?: string } | null;
  ev: {
    on(event: "messages.upsert", listener: (event: { messages: WhatsAppInbound[]; type?: string }) => void): void;
    on(event: "connection.update", listener: (event: WhatsAppConnectionUpdate) => void): void;
    on(event: "creds.update", listener: () => void): void;
  };
  sendMessage(jid: string, content: { text: string }): Promise<{ key?: WhatsAppMessageKey } | undefined>;
  requestPairingCode?(phone: string): Promise<string>;
  end?(error?: Error): void;
  logout?(): Promise<void>;
}
export interface WhatsAppConnectionUpdate {
  connection?: "open" | "connecting" | "close";
  qr?: string;
  lastDisconnect?: { error?: unknown; date?: Date };
  isNewLogin?: boolean;
}
export interface WhatsAppHandlers {
  receive(message: ChannelMessage): Promise<void>;
  approve(answer: ChannelApproval): Promise<void>;
}
export interface WhatsAppChannelOptions {
  store: SessionStore;
  operator: string;
  allowedUsers: readonly string[];
  allowedChats?: readonly string[];
  approvalTtlMs?: number;
  maxConcurrentTurns?: number;
  now?: () => number;
  log?: (message: string) => void;
  /** Download de mídia (Baileys downloadMediaMessage) para transcrição. */
  downloadAudio?: (message: WhatsAppInbound) => Promise<Uint8Array>;
}

const TEXT_LIMIT = 4096;
const APPROVAL_TTL_MS = 300_000;

export function normalizeWhatsAppUser(value: string): string {
  const trimmed = value.trim().toLowerCase();
  if (trimmed.endsWith("@s.whatsapp.net") || trimmed.endsWith("@lid")) {
    return trimmed.split("@")[0]!.split(":")[0]!;
  }
  return trimmed.replace(/\D/g, "");
}
export function normalizeWhatsAppChat(value: string): string {
  const trimmed = value.trim().toLowerCase();
  if (trimmed.includes("@")) return trimmed;
  const digits = trimmed.replace(/\D/g, "");
  return digits ? `${digits}@s.whatsapp.net` : trimmed;
}
export function whatsappText(message: WhatsAppInbound): string {
  const body = message.message;
  return (body?.conversation ?? body?.extendedTextMessage?.text ??
    body?.imageMessage?.caption ?? body?.videoMessage?.caption ??
    body?.documentMessage?.caption ?? "").trim();
}
export function whatsappChunks(text: string, limit = TEXT_LIMIT): string[] {
  return textChunks(text, limit);
}

interface ApprovalRow {
  token: string;
  identity: string;
  turn_id: string;
  binding_digest: string;
  user_id: string;
  chat_id: string;
  expires_at: number;
  used_at: number | null;
}

export class WhatsAppChannel implements ChannelAdapter {
  private socket: WhatsAppSocket | undefined;
  private handlers: WhatsAppHandlers | undefined;
  private allowedUsers: Set<string>;
  private allowedChats: Set<string>;
  private readonly chains = new Map<string, Promise<void>>();
  private readonly inFlight = new Set<Promise<void>>();
  private readonly dispatching = new Set<string>();
  private readonly now: () => number;
  private readonly log: (message: string) => void;

  constructor(private readonly options: WhatsAppChannelOptions) {
    this.allowedUsers = new Set(options.allowedUsers.map(normalizeWhatsAppUser).filter(Boolean));
    this.allowedChats = new Set((options.allowedChats ?? []).map(normalizeWhatsAppChat).filter(Boolean));
    if (!this.allowedUsers.size) throw new Error("Allowlist de usuários do WhatsApp vazia");
    this.now = options.now ?? Date.now;
    this.log = options.log ?? ((message) => console.error(message));
    options.store.db.exec(`
      CREATE TABLE IF NOT EXISTS whatsapp_inbox (
        id TEXT PRIMARY KEY, event TEXT NOT NULL, created_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS whatsapp_seen (
        id TEXT PRIMARY KEY, created_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS whatsapp_approvals (
        token TEXT PRIMARY KEY, identity TEXT NOT NULL, turn_id TEXT NOT NULL,
        binding_digest TEXT NOT NULL, user_id TEXT NOT NULL, chat_id TEXT NOT NULL,
        expires_at INTEGER NOT NULL, used_at INTEGER);
      CREATE TABLE IF NOT EXISTS whatsapp_deliveries (
        delivery_id TEXT NOT NULL, chunk_index INTEGER NOT NULL,
        message_id TEXT, PRIMARY KEY(delivery_id, chunk_index));`);
    ensureInboxColumns(options.store.db, "whatsapp_inbox");
    resetInboxBackoff(options.store.db, "whatsapp_inbox");
    this.prune();
  }

  setAllowedUsers(users: readonly string[], chats?: readonly string[]): void {
    const normalized = new Set(users.map(normalizeWhatsAppUser).filter(Boolean));
    if (!normalized.size) throw new Error("Allowlist de usuários do WhatsApp vazia");
    this.allowedUsers = normalized;
    if (chats) this.allowedChats = new Set(chats.map(normalizeWhatsAppChat).filter(Boolean));
  }
  private stopInboxRetry: (() => void) | undefined;
  attach(handlers: WhatsAppHandlers): void {
    this.handlers = handlers;
    this.stopInboxRetry ??= startInboxRetry(() => this.dispatchPending());
  }
  bind(socket: WhatsAppSocket): void {
    this.socket = socket;
    socket.ev.on("messages.upsert", (event) => {
      for (const message of event.messages ?? []) this.claim(message);
      this.dispatchPending();
    });
    this.dispatchPending();
  }
  unbind(socket?: WhatsAppSocket): void {
    if (!socket || this.socket === socket) this.socket = undefined;
  }

  isAuthorizedIdentity(identity: ChannelIdentity): boolean {
    return this.authorized(identity.user, identity.thread);
  }
  private authorized(user: string, chat: string): boolean {
    return this.allowedUsers.has(normalizeWhatsAppUser(user)) &&
      (!this.allowedChats.size || this.allowedChats.has(normalizeWhatsAppChat(chat)));
  }
  private requireSocket(): WhatsAppSocket {
    if (!this.socket) throw new Error("WhatsApp desconectado; entrega fica na outbox para retry");
    return this.socket;
  }

  async send(identity: ChannelIdentity, text: string, deliveryId?: string): Promise<void> {
    const socket = this.requireSocket();
    const chunks = whatsappChunks(text.trim() ? text : "(resposta vazia)");
    for (const [index, chunk] of chunks.entries()) {
      if (deliveryId && this.recordedDelivery(deliveryId, index)) continue;
      const sent = await socket.sendMessage(identity.thread, { text: chunk });
      if (deliveryId) this.recordDelivery(deliveryId, index, sent?.key?.id ?? null);
    }
  }

  async requestApproval(
    identity: ChannelIdentity,
    turnId: string,
    request: ApprovalRequest,
    argumentsValue: unknown,
  ): Promise<void> {
    const token = randomBytes(6).toString("hex").toUpperCase();
    const details = JSON.stringify({ tool: request.tool_name, arguments: argumentsValue }, null, 2) ?? "";
    const db = this.options.store.db;
    db.prepare("DELETE FROM whatsapp_approvals WHERE turn_id=? AND binding_digest=? AND used_at IS NULL")
      .run(turnId, request.binding_digest);
    db.prepare(`INSERT INTO whatsapp_approvals
      (token,identity,turn_id,binding_digest,user_id,chat_id,expires_at)
      VALUES (?,?,?,?,?,?,?)`)
      .run(token, JSON.stringify(identity), turnId, request.binding_digest,
        normalizeWhatsAppUser(identity.user), identity.thread,
        this.now() + (this.options.approvalTtlMs ?? APPROVAL_TTL_MS));
    // Detalhes completos primeiro; o código só aparece no fim. Em grupo sem
    // allowlist explícita, a aprovação vai para a DM de quem pediu.
    const isGroup = identity.thread.endsWith("@g.us");
    const destination = isGroup && !this.allowedChats.has(normalizeWhatsAppChat(identity.thread))
      ? `${normalizeWhatsAppUser(identity.user)}@s.whatsapp.net`
      : identity.thread;
    const text = [
      "Aprovar a execução?", "", "```", details, "```", "",
      `Responda: aprovar ${token}`,
      `Ou: recusar ${token}`,
    ].join("\n");
    const socket = this.requireSocket();
    for (const chunk of whatsappChunks(text)) await socket.sendMessage(destination, { text: chunk });
  }

  private claim(message: WhatsAppInbound): void {
    const id = message.key.id?.trim();
    const chat = message.key.remoteJid?.trim().toLowerCase();
    if (!id || !chat || message.key.fromMe) return;
    if (chat === "status@broadcast" || chat.endsWith("@broadcast")) return;
    const payload = JSON.stringify(message);
    if (payload.length > 256 * 1024) return;
    const db = this.options.store.db;
    db.exec("BEGIN IMMEDIATE");
    try {
      const inserted = db.prepare("INSERT OR IGNORE INTO whatsapp_seen(id,created_at) VALUES (?,?)")
        .run(`${chat}:${id}`, this.now());
      if (inserted.changes) {
        db.prepare("INSERT OR IGNORE INTO whatsapp_inbox(id,event,created_at) VALUES (?,?,?)")
          .run(`${chat}:${id}`, payload, this.now());
      }
      db.exec("COMMIT");
    } catch (error) {
      try { db.exec("ROLLBACK"); } catch { /* já revertido */ }
      throw error;
    }
  }

  dispatchPending(): void {
    if (!this.handlers) return;
    const db = this.options.store.db;
    for (const row of dueInboxRows(db, "whatsapp_inbox", "id", this.now())) {
      const id = String(row.key);
      if (this.dispatching.has(id)) continue;
      if (this.inFlight.size >= (this.options.maxConcurrentTurns ?? 4)) break;
      let parsed: WhatsAppInbound;
      try {
        parsed = JSON.parse(row.event) as WhatsAppInbound;
      } catch (error) {
        if (failInboxRow(db, "whatsapp_inbox", "id", id, this.now(), error))
          this.log(`WhatsApp: mensagem ${id} foi para a dead-letter da inbox`);
        continue;
      }
      this.dispatching.add(id);
      const task = this.dispatch(parsed);
      void task.then(
        () => deleteInboxRow(db, "whatsapp_inbox", "id", id),
        (error: unknown) => {
          if (failInboxRow(db, "whatsapp_inbox", "id", id, this.now(), error))
            this.log(`WhatsApp: mensagem ${id} foi para a dead-letter da inbox`);
          else this.log(`WhatsApp: mensagem segue na inbox para replay (${error instanceof Error ? error.message : "erro"})`);
        },
      ).finally(() => this.dispatching.delete(id));
    }
  }

  async drain(): Promise<void> {
    this.stopInboxRetry?.();
    this.stopInboxRetry = undefined;
    while (this.inFlight.size) await Promise.allSettled([...this.inFlight]);
  }

  private async dispatch(message: WhatsAppInbound): Promise<void> {
    const chat = message.key.remoteJid!.toLowerCase();
    const senderJid = (message.key.participant ?? chat).toLowerCase();
    const user = normalizeWhatsAppUser(senderJid);
    const text = whatsappText(message);
    const audioMessage = message.message?.audioMessage;
    if (!text && !audioMessage) return;
    const identity: ChannelIdentity = {
      channel: "whatsapp", operator: this.options.operator, user, thread: chat,
    };
    const approval = /^(aprovar|recusar|approve|deny)\s+([A-F0-9]{12})$/i.exec(text);
    if (approval && this.allowedUsers.has(user)) {
      await this.enqueue(sessionKey(identity), () =>
        this.resolveApproval(identity, approval[2]!.toUpperCase(),
          ["aprovar", "approve"].includes(approval[1]!.toLowerCase())));
      return;
    }
    if (!this.authorized(user, chat)) return;
    if (chat.endsWith("@g.us") && !this.mentionsSelf(message)) return;
    await this.enqueue(sessionKey(identity), async () => {
      let audio: { bytes: Uint8Array; mimeType: string } | undefined;
      if (audioMessage) {
        if (!this.options.downloadAudio)
          throw new Error("Download de áudio do WhatsApp indisponível");
        audio = {
          bytes: await this.options.downloadAudio(message),
          mimeType: audioMessage.mimetype ?? "audio/ogg",
        };
      }
      await this.handlers!.receive({
        ...identity, id: `${chat}:${message.key.id}`, text,
        ...(audio ? { audio } : {}),
      });
    });
  }

  private mentionsSelf(message: WhatsAppInbound): boolean {
    const own = this.socket?.user?.id;
    if (!own) return false;
    const ownUser = normalizeWhatsAppUser(own);
    const context = message.message?.extendedTextMessage?.contextInfo;
    if (context?.mentionedJid?.some((jid) => normalizeWhatsAppUser(jid) === ownUser)) return true;
    return Boolean(context?.participant && normalizeWhatsAppUser(context.participant) === ownUser);
  }

  private async resolveApproval(identity: ChannelIdentity, token: string, approved: boolean): Promise<void> {
    const db = this.options.store.db;
    const row = db.prepare("SELECT * FROM whatsapp_approvals WHERE token=?").get(token) as ApprovalRow | undefined;
    if (!row || row.user_id !== normalizeWhatsAppUser(identity.user)) return;
    if (row.used_at !== null || row.expires_at <= this.now()) return;
    const claim = db.prepare(
      "UPDATE whatsapp_approvals SET used_at=? WHERE token=? AND used_at IS NULL AND expires_at>?",
    ).run(this.now(), token, this.now());
    if (!claim.changes) return;
    const stored = JSON.parse(row.identity) as ChannelIdentity;
    await this.handlers!.approve({
      ...stored, turnId: row.turn_id, bindingDigest: row.binding_digest, approved,
    });
  }

  private enqueue(session: string, task: () => Promise<void>): Promise<void> {
    const previous = this.chains.get(session) ?? Promise.resolve();
    const run = previous.catch(() => {}).then(task);
    this.chains.set(session, run);
    this.inFlight.add(run);
    void run.catch(() => {}).finally(() => {
      this.inFlight.delete(run);
      if (this.chains.get(session) === run) this.chains.delete(session);
      this.dispatchPending();
    });
    return run;
  }

  private recordedDelivery(deliveryId: string, index: number): boolean {
    return Boolean(this.options.store.db.prepare(
      "SELECT 1 FROM whatsapp_deliveries WHERE delivery_id=? AND chunk_index=?",
    ).get(deliveryId, index));
  }
  private recordDelivery(deliveryId: string, index: number, messageId: string | null): void {
    this.options.store.db.prepare(
      "INSERT OR IGNORE INTO whatsapp_deliveries(delivery_id,chunk_index,message_id) VALUES (?,?,?)",
    ).run(deliveryId, index, messageId);
  }
  private prune(): void {
    const db = this.options.store.db;
    const cutoff = this.now() - 7 * 86_400_000;
    db.prepare("DELETE FROM whatsapp_seen WHERE created_at<? AND id NOT IN (SELECT id FROM whatsapp_inbox)").run(cutoff);
    db.prepare("DELETE FROM whatsapp_approvals WHERE expires_at<?").run(this.now() - 86_400_000);
    db.prepare(`DELETE FROM whatsapp_deliveries WHERE rowid NOT IN
      (SELECT rowid FROM whatsapp_deliveries ORDER BY rowid DESC LIMIT 2000)`).run();
  }
}
