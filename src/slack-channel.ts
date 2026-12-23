// Slack direto do operador via Socket Mode: sem Request URL pública e
// sem relay. App token abre o WebSocket; bot token usa a Web API.
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { deleteInboxRow, dueInboxRows, ensureInboxColumns, failInboxRow, resetInboxBackoff, startInboxRetry } from "./inbox.js";
import { sessionKey, type ChannelAdapter, type ChannelApproval, type ChannelIdentity, type ChannelMessage } from "./channel.js";
import { sleep, textChunks } from "./channel-text.js";
import type { ApprovalRequest } from "./engine-contract.js";
import type { SessionStore } from "./session-store.js";

export interface SlackSocket {
  send(data: string): void;
  close(code?: number, reason?: string): void;
  addEventListener(type: "message", listener: (event: { data: unknown }) => void): void;
  addEventListener(type: "close" | "error", listener: (event: unknown) => void): void;
  addEventListener(type: "open", listener: () => void): void;
}
export type SlackSocketFactory = (url: string) => SlackSocket;
export interface SlackHandlers {
  receive(message: ChannelMessage): Promise<void>;
  approve(answer: ChannelApproval): Promise<void>;
}
export interface SlackChannelOptions {
  store: SessionStore;
  operator: string;
  appToken: string;
  botToken: string;
  allowedUsers: readonly string[];
  allowedChannels?: readonly string[];
  apiBase?: string;
  fetch?: typeof fetch;
  socketFactory?: SlackSocketFactory;
  approvalTtlMs?: number;
  now?: () => number;
  log?: (message: string) => void;
  onHealth?: (state: import("./panel-health.js").ConnectionState) => void;
}

const apiResponse = z.object({
  ok: z.boolean(),
  error: z.string().optional(),
  url: z.string().url().optional(),
  user_id: z.string().optional(),
  team_id: z.string().optional(),
  ts: z.string().optional(),
  channel: z.object({ id: z.string() }).optional(),
}).passthrough();
const envelopeSchema = z.object({
  envelope_id: z.string().optional(),
  type: z.string(),
  accepts_response_payload: z.boolean().optional(),
  payload: z.record(z.string(), z.unknown()).optional(),
}).passthrough();

interface ApprovalRow {
  token: string; identity: string; turn_id: string; binding_digest: string;
  user_id: string; channel_id: string; expires_at: number; used_at: number | null;
}

export class SlackChannel implements ChannelAdapter {
  private handlers: SlackHandlers | undefined;
  private botUserId: string | undefined;
  private allowedUsers: Set<string>;
  private allowedChannels: Set<string>;
  private readonly chains = new Map<string, Promise<void>>();
  private readonly inFlight = new Set<Promise<void>>();
  private readonly dispatching = new Set<string>();
  private readonly now: () => number;
  private readonly log: (message: string) => void;

  constructor(private readonly options: SlackChannelOptions) {
    if (!options.appToken.startsWith("xapp-")) throw new Error("Slack app token inválido");
    if (!options.botToken.startsWith("xoxb-")) throw new Error("Slack bot token inválido");
    this.allowedUsers = new Set(options.allowedUsers);
    this.allowedChannels = new Set(options.allowedChannels ?? []);
    if (!this.allowedUsers.size) throw new Error("Allowlist de usuários do Slack vazia");
    this.now = options.now ?? Date.now;
    this.log = options.log ?? ((message) => console.error(message));
    options.store.db.exec(`
      CREATE TABLE IF NOT EXISTS slack_inbox (
        id TEXT PRIMARY KEY, event TEXT NOT NULL, created_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS slack_seen (
        id TEXT PRIMARY KEY, created_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS slack_approvals (
        token TEXT PRIMARY KEY, identity TEXT NOT NULL, turn_id TEXT NOT NULL,
        binding_digest TEXT NOT NULL, user_id TEXT NOT NULL, channel_id TEXT NOT NULL,
        expires_at INTEGER NOT NULL, used_at INTEGER);
      CREATE TABLE IF NOT EXISTS slack_deliveries (
        delivery_id TEXT NOT NULL, chunk_index INTEGER NOT NULL, message_ts TEXT,
        PRIMARY KEY(delivery_id, chunk_index));`);
    ensureInboxColumns(options.store.db, "slack_inbox");
    resetInboxBackoff(options.store.db, "slack_inbox");
    this.prune();
  }

  private stopInboxRetry: (() => void) | undefined;
  /** Allowlist recarregada da configuração sem reiniciar o canal. */
  setAllowedUsers(users: readonly string[], channels?: readonly string[]): void {
    if (!users.length) throw new Error("Allowlist de usuários vazia");
    this.allowedUsers = new Set(users);
    if (channels) this.allowedChannels = new Set(channels);
  }
  attach(handlers: SlackHandlers): void {
    this.handlers = handlers;
    this.stopInboxRetry ??= startInboxRetry(() => this.dispatchPending());
  }
  isAuthorizedIdentity(identity: ChannelIdentity): boolean {
    const [channel] = identity.thread.split(":");
    return this.authorized(identity.user, channel ?? "");
  }
  private authorized(user: string, channel: string): boolean {
    return this.allowedUsers.has(user) &&
      (!this.allowedChannels.size || this.allowedChannels.has(channel));
  }

  private async api(method: string, token: string, body: Record<string, unknown> = {}): Promise<z.infer<typeof apiResponse>> {
    const base = (this.options.apiBase ?? "https://slack.com/api").replace(/\/$/, "");
    for (let attempt = 0; attempt < 4; attempt++) {
      const response = await (this.options.fetch ?? fetch)(`${base}/${method}`, {
        method: "POST", redirect: "error", signal: AbortSignal.timeout(30_000),
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json; charset=utf-8" },
        body: JSON.stringify(body),
      });
      if (response.status === 429 && attempt < 3) {
        const retry = Math.min(30, Math.max(1, Number(response.headers.get("retry-after") ?? 1)));
        await new Promise((resolve) => setTimeout(resolve, retry * 1000));
        continue;
      }
      if (!response.ok) throw new Error(`Slack API ${method} falhou (${response.status})`);
      const parsed = apiResponse.parse(await response.json());
      if (!parsed.ok) throw new Error(`Slack API ${method} falhou: ${parsed.error ?? "unknown"}`);
      return parsed;
    }
    throw new Error(`Slack API ${method} rate limited`);
  }

  async connectOnce(signal: AbortSignal): Promise<void> {
    if (!this.handlers) throw new Error("Slack sem handlers anexados");
    const auth = await this.api("auth.test", this.options.botToken);
    this.botUserId = auth.user_id;
    if (!this.botUserId) throw new Error("Slack auth.test sem user_id");
    const opened = await this.api("apps.connections.open", this.options.appToken);
    if (!opened.url?.startsWith("wss://")) throw new Error("Slack Socket Mode sem URL WSS");
    const factory = this.options.socketFactory ?? ((url: string) => new WebSocket(url) as unknown as SlackSocket);
    const socket = factory(opened.url);
    this.dispatchPending();
    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const done = (error?: Error) => {
        if (settled) return;
        settled = true;
        signal.removeEventListener("abort", onAbort);
        if (error) reject(error); else resolve();
      };
      const onAbort = () => { socket.close(1000, "shutdown"); done(); };
      signal.addEventListener("abort", onAbort, { once: true });
      socket.addEventListener("message", (event) => {
        try { this.handleFrame(socket, event.data); }
        catch (error) { this.log(`Slack: frame inválido (${error instanceof Error ? error.message : "erro"})`); }
      });
      socket.addEventListener("close", () => done());
      socket.addEventListener("error", () => done(new Error("Slack WebSocket falhou")));
    });
  }

  async run(signal: AbortSignal): Promise<void> {
    let backoff = 1000;
    while (!signal.aborted) {
      try {
        await this.connectOnce(signal);
        this.options.onHealth?.("reconnecting");
        backoff = 1000;
      } catch (error) {
        if (signal.aborted) break;
        this.options.onHealth?.("reconnecting");
        this.log(`Slack desconectado (${error instanceof Error ? error.message : "erro"}); reconectando em ${backoff}ms`);
        await sleep(backoff, signal);
        backoff = Math.min(backoff * 2, 30_000);
      }
    }
    await this.drain();
  }

  handleFrame(socket: SlackSocket, data: unknown): void {
    const text = typeof data === "string" ? data : Buffer.from(data as ArrayBuffer).toString("utf8");
    if (text.length > 1024 * 1024) throw new Error("frame grande demais");
    const envelope = envelopeSchema.parse(JSON.parse(text));
    const ack = () => {
      if (envelope.envelope_id) socket.send(JSON.stringify({ envelope_id: envelope.envelope_id }));
    };
    if (envelope.type === "hello") { this.options.onHealth?.("connected"); ack(); return; }
    if (envelope.type === "disconnect") { this.options.onHealth?.("reconnecting"); ack(); socket.close(1000, "reconnect"); return; }
    if (!envelope.payload) { ack(); return; }
    const payload = envelope.payload;
    const authorization = (payload.authorizations as Array<{ user_id?: string }> | undefined)?.[0];
    if (authorization?.user_id) this.botUserId = authorization.user_id;
    const id = String(payload.event_id ?? envelope.envelope_id ?? "");
    if (!id) { ack(); return; }
    // Ack só depois de persistir na inbox: se o claim falhar, o Slack
    // reentrega em vez de o evento se perder.
    this.claim(id, envelope.type, payload);
    ack();
    this.dispatchPending();
  }

  private claim(id: string, type: string, payload: Record<string, unknown>): void {
    const db = this.options.store.db;
    db.exec("BEGIN IMMEDIATE");
    try {
      const inserted = db.prepare("INSERT OR IGNORE INTO slack_seen(id,created_at) VALUES (?,?)")
        .run(id, this.now());
      if (inserted.changes) {
        db.prepare("INSERT OR IGNORE INTO slack_inbox(id,event,created_at) VALUES (?,?,?)")
          .run(id, JSON.stringify({ type, payload }), this.now());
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
    for (const row of dueInboxRows(db, "slack_inbox", "id", this.now())) {
      const id = String(row.key);
      if (this.dispatching.has(id) || this.inFlight.size >= 4) continue;
      let parsed: { type: string; payload: Record<string, unknown> };
      try {
        parsed = JSON.parse(row.event) as { type: string; payload: Record<string, unknown> };
      } catch (error) {
        if (failInboxRow(db, "slack_inbox", "id", id, this.now(), error))
          this.log(`Slack: evento ${id} foi para a dead-letter da inbox`);
        continue;
      }
      this.dispatching.add(id);
      const task = this.dispatch(parsed.type, parsed.payload);
      void task.then(
        () => deleteInboxRow(db, "slack_inbox", "id", id),
        (error: unknown) => {
          if (failInboxRow(db, "slack_inbox", "id", id, this.now(), error))
            this.log(`Slack: evento ${id} foi para a dead-letter da inbox`);
          else this.log(`Slack: evento segue na inbox para replay (${error instanceof Error ? error.message : "erro"})`);
        },
      ).finally(() => this.dispatching.delete(id));
    }
  }
  async drain(): Promise<void> {
    this.stopInboxRetry?.();
    this.stopInboxRetry = undefined;
    while (this.inFlight.size) await Promise.allSettled([...this.inFlight]);
  }

  private async dispatch(type: string, payload: Record<string, unknown>): Promise<void> {
    if (type === "interactive") return this.dispatchInteractive(payload);
    if (type !== "events_api") return;
    const event = payload.event as Record<string, unknown> | undefined;
    if (!event || !["message", "app_mention"].includes(String(event.type))) return;
    if (event.bot_id || event.subtype || event.user === this.botUserId) return;
    const user = String(event.user ?? "");
    const channel = String(event.channel ?? "");
    const ts = String(event.ts ?? "");
    let text = String(event.text ?? "").trim();
    if (!user || !channel || !ts || !text || !this.authorized(user, channel)) return;
    const isDm = event.channel_type === "im" || channel.startsWith("D");
    if (!isDm && event.type !== "app_mention") return;
    if (this.botUserId) text = text.replaceAll(`<@${this.botUserId}>`, "").trim();
    if (!text) return;
    const threadTs = String(event.thread_ts ?? ts);
    const identity: ChannelIdentity = {
      channel: "slack", operator: this.options.operator, user,
      thread: `${channel}:${threadTs}`,
    };
    await this.enqueue(sessionKey(identity), () => this.handlers!.receive({
      ...identity, id: `${channel}:${ts}`, text,
    }));
  }

  private async dispatchInteractive(payload: Record<string, unknown>): Promise<void> {
    if (payload.type !== "block_actions") return;
    const user = (payload.user as { id?: string } | undefined)?.id ?? "";
    const channel = (payload.channel as { id?: string } | undefined)?.id ?? "";
    const action = (payload.actions as Array<Record<string, unknown>> | undefined)?.[0];
    const value = String(action?.value ?? "");
    const match = /^(accept|decline):([A-Za-z0-9_-]{16,64})$/.exec(value);
    if (!match || !this.allowedUsers.has(user)) return;
    const row = this.options.store.db.prepare("SELECT * FROM slack_approvals WHERE token=?")
      .get(match[2]!) as ApprovalRow | undefined;
    if (!row || row.user_id !== user) return;
    const identity = JSON.parse(row.identity) as ChannelIdentity;
    await this.enqueue(sessionKey(identity), async () => {
      if (row.used_at !== null || row.expires_at <= this.now()) return;
      const claim = this.options.store.db.prepare(
        "UPDATE slack_approvals SET used_at=? WHERE token=? AND used_at IS NULL AND expires_at>?",
      ).run(this.now(), match[2]!, this.now());
      if (!claim.changes) return;
      await this.handlers!.approve({
        ...identity, turnId: row.turn_id, bindingDigest: row.binding_digest,
        approved: match[1] === "accept",
      });
    });
    void channel;
  }

  async send(identity: ChannelIdentity, text: string, deliveryId?: string): Promise<void> {
    const [channel, threadTs] = identity.thread.split(":");
    const chunks = textChunks(text.trim() ? text : "(resposta vazia)", 3500);
    for (const [index, chunk] of chunks.entries()) {
      if (deliveryId && this.recordedDelivery(deliveryId, index)) continue;
      const sent = await this.api("chat.postMessage", this.options.botToken, {
        channel, text: chunk, thread_ts: threadTs, unfurl_links: false, unfurl_media: false,
      });
      if (deliveryId) this.recordDelivery(deliveryId, index, sent.ts ?? null);
    }
  }

  async requestApproval(
    identity: ChannelIdentity,
    turnId: string,
    request: ApprovalRequest,
    argumentsValue: unknown,
  ): Promise<void> {
    const [channel, threadTs] = identity.thread.split(":");
    const isDm = channel?.startsWith("D");
    let destination = channel!;
    let destinationThread: string | undefined = threadTs;
    if (!isDm && !this.allowedChannels.has(channel!)) {
      const opened = await this.api("conversations.open", this.options.botToken, { users: identity.user });
      destination = opened.channel?.id ?? destination;
      destinationThread = undefined;
    }
    const token = randomBytes(18).toString("base64url");
    const db = this.options.store.db;
    db.prepare("DELETE FROM slack_approvals WHERE turn_id=? AND binding_digest=? AND used_at IS NULL")
      .run(turnId, request.binding_digest);
    db.prepare(`INSERT INTO slack_approvals
      (token,identity,turn_id,binding_digest,user_id,channel_id,expires_at)
      VALUES (?,?,?,?,?,?,?)`)
      .run(token, JSON.stringify(identity), turnId, request.binding_digest, identity.user,
        destination, this.now() + (this.options.approvalTtlMs ?? 300_000));
    const details = JSON.stringify({ tool: request.tool_name, arguments: argumentsValue }, null, 2) ?? "";
    const chunks = textChunks(`Aprovar a execução?\n\n\`\`\`\n${details}\n\`\`\``, 3000);
    for (const [index, chunk] of chunks.entries()) {
      const last = index === chunks.length - 1;
      await this.api("chat.postMessage", this.options.botToken, {
        channel: destination,
        text: chunk,
        ...(destinationThread ? { thread_ts: destinationThread } : {}),
        unfurl_links: false,
        ...(last ? { blocks: [
          { type: "section", text: { type: "mrkdwn", text: chunk } },
          { type: "actions", elements: [
            { type: "button", text: { type: "plain_text", text: "Aprovar" },
              style: "primary", action_id: "vectora_approve", value: `accept:${token}` },
            { type: "button", text: { type: "plain_text", text: "Recusar" },
              style: "danger", action_id: "vectora_decline", value: `decline:${token}` },
          ] },
        ] } : {}),
      });
    }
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
      "SELECT 1 FROM slack_deliveries WHERE delivery_id=? AND chunk_index=?",
    ).get(deliveryId, index));
  }
  private recordDelivery(deliveryId: string, index: number, ts: string | null): void {
    this.options.store.db.prepare(
      "INSERT OR IGNORE INTO slack_deliveries(delivery_id,chunk_index,message_ts) VALUES (?,?,?)",
    ).run(deliveryId, index, ts);
  }
  private prune(): void {
    const db = this.options.store.db;
    db.prepare("DELETE FROM slack_seen WHERE created_at<? AND id NOT IN (SELECT id FROM slack_inbox)")
      .run(this.now() - 7 * 86_400_000);
    db.prepare("DELETE FROM slack_approvals WHERE expires_at<?").run(this.now() - 86_400_000);
    db.prepare(`DELETE FROM slack_deliveries WHERE rowid NOT IN
      (SELECT rowid FROM slack_deliveries ORDER BY rowid DESC LIMIT 2000)`).run();
  }
}
