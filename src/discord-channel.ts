// Discord direto do operador via Gateway: sem relay hospedado.
// Heartbeat, resume, intents mínimos e REST para respostas/aprovações.
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { deleteInboxRow, dueInboxRows, ensureInboxColumns, failInboxRow, resetInboxBackoff, startInboxRetry } from "./inbox.js";
import { sessionKey, type ChannelAdapter, type ChannelApproval, type ChannelIdentity, type ChannelMessage } from "./channel.js";
import { sleep, textChunks } from "./channel-text.js";
import type { ApprovalRequest } from "./engine-contract.js";
import type { SessionStore } from "./session-store.js";

export interface DiscordSocket {
  send(data: string): void;
  close(code?: number, reason?: string): void;
  addEventListener(type: "message", listener: (event: { data: unknown }) => void): void;
  addEventListener(type: "close" | "error", listener: (event: { code?: number }) => void): void;
  addEventListener(type: "open", listener: () => void): void;
}
export interface DiscordHandlers {
  receive(message: ChannelMessage): Promise<void>;
  approve(answer: ChannelApproval): Promise<void>;
}
export interface DiscordChannelOptions {
  store: SessionStore;
  operator: string;
  botToken: string;
  allowedUsers: readonly string[];
  allowedChannels?: readonly string[];
  allowedGuilds?: readonly string[];
  apiBase?: string;
  fetch?: typeof fetch;
  socketFactory?: (url: string) => DiscordSocket;
  approvalTtlMs?: number;
  now?: () => number;
  random?: () => number;
  log?: (message: string) => void;
  onHealth?: (state: import("./panel-health.js").ConnectionState) => void;
}

const gatewaySchema = z.object({
  url: z.string().url(),
  shards: z.number().int().positive().optional(),
  session_start_limit: z.object({
    total: z.number(), remaining: z.number(), reset_after: z.number(), max_concurrency: z.number(),
  }).optional(),
});
const frameSchema = z.object({
  op: z.number().int(),
  d: z.unknown().nullable().optional(),
  s: z.number().int().nullable().optional(),
  t: z.string().nullable().optional(),
});
interface ApprovalRow {
  token: string; identity: string; turn_id: string; binding_digest: string;
  user_id: string; channel_id: string; expires_at: number; used_at: number | null;
}
export const DISCORD_INTENTS = (1 << 0) | (1 << 9) | (1 << 12) | (1 << 15);

export class DiscordChannel implements ChannelAdapter {
  private handlers: DiscordHandlers | undefined;
  private botUserId: string | undefined;
  private sessionId: string | undefined;
  private resumeUrl: string | undefined;
  private sequence: number | null = null;
  private allowedUsers: Set<string>;
  private allowedChannels: Set<string>;
  private readonly allowedGuilds: Set<string>;
  private readonly chains = new Map<string, Promise<void>>();
  private readonly inFlight = new Set<Promise<void>>();
  private readonly dispatching = new Set<string>();
  private readonly now: () => number;
  private readonly log: (message: string) => void;

  constructor(private readonly options: DiscordChannelOptions) {
    if (!options.botToken.trim()) throw new Error("Discord bot token ausente");
    this.allowedUsers = new Set(options.allowedUsers);
    this.allowedChannels = new Set(options.allowedChannels ?? []);
    this.allowedGuilds = new Set(options.allowedGuilds ?? []);
    if (!this.allowedUsers.size) throw new Error("Allowlist de usuários do Discord vazia");
    this.now = options.now ?? Date.now;
    this.log = options.log ?? ((message) => console.error(message));
    options.store.db.exec(`
      CREATE TABLE IF NOT EXISTS discord_inbox (
        id TEXT PRIMARY KEY, event TEXT NOT NULL, created_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS discord_seen (
        id TEXT PRIMARY KEY, created_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS discord_approvals (
        token TEXT PRIMARY KEY, identity TEXT NOT NULL, turn_id TEXT NOT NULL,
        binding_digest TEXT NOT NULL, user_id TEXT NOT NULL, channel_id TEXT NOT NULL,
        expires_at INTEGER NOT NULL, used_at INTEGER);
      CREATE TABLE IF NOT EXISTS discord_deliveries (
        delivery_id TEXT NOT NULL, chunk_index INTEGER NOT NULL, message_id TEXT,
        PRIMARY KEY(delivery_id, chunk_index));`);
    ensureInboxColumns(options.store.db, "discord_inbox");
    resetInboxBackoff(options.store.db, "discord_inbox");
    this.prune();
  }

  private stopInboxRetry: (() => void) | undefined;
  /** Allowlist recarregada da configuração sem reiniciar o canal. */
  setAllowedUsers(users: readonly string[], channels?: readonly string[]): void {
    if (!users.length) throw new Error("Allowlist de usuários vazia");
    this.allowedUsers = new Set(users);
    if (channels) this.allowedChannels = new Set(channels);
  }
  attach(handlers: DiscordHandlers): void {
    this.handlers = handlers;
    this.stopInboxRetry ??= startInboxRetry(() => this.dispatchPending());
  }
  isAuthorizedIdentity(identity: ChannelIdentity): boolean {
    const [channel, guild] = identity.thread.split(":");
    return this.authorized(identity.user, channel ?? "", guild || undefined);
  }
  private authorized(user: string, channel: string, guild?: string): boolean {
    return this.allowedUsers.has(user) &&
      (!this.allowedChannels.size || this.allowedChannels.has(channel)) &&
      (!guild || !this.allowedGuilds.size || this.allowedGuilds.has(guild));
  }

  private async api(path: string, init: RequestInit = {}): Promise<unknown> {
    const base = (this.options.apiBase ?? "https://discord.com/api/v10").replace(/\/$/, "");
    for (let attempt = 0; attempt < 4; attempt++) {
      const response = await (this.options.fetch ?? fetch)(`${base}${path}`, {
        ...init, redirect: "error", signal: AbortSignal.timeout(30_000),
        headers: {
          Authorization: `Bot ${this.options.botToken}`,
          "Content-Type": "application/json",
          "User-Agent": "VectoraBot (https://github.com/vectora-workspace-ai/vectora-bot, 0.1.0)",
          ...Object.fromEntries(new Headers(init.headers)),
        },
      });
      if (response.status === 429 && attempt < 3) {
        const body = await response.clone().json().catch(() => ({})) as { retry_after?: number };
        await new Promise((resolve) => setTimeout(resolve,
          Math.min(30_000, Math.max(250, (body.retry_after ?? 1) * 1000))));
        continue;
      }
      if (!response.ok) throw new Error(`Discord API falhou (${response.status})`);
      if (response.status === 204) return undefined;
      return response.json();
    }
    throw new Error("Discord API rate limited");
  }

  async connectOnce(signal: AbortSignal): Promise<void> {
    if (!this.handlers) throw new Error("Discord sem handlers anexados");
    let gatewayUrl = this.resumeUrl;
    if (!gatewayUrl) {
      const gateway = gatewaySchema.parse(await this.api("/gateway/bot"));
      gatewayUrl = gateway.url;
    }
    const separator = gatewayUrl.includes("?") ? "&" : "?";
    const url = `${gatewayUrl}${separator}v=10&encoding=json`;
    const factory = this.options.socketFactory ??
      ((target: string) => new WebSocket(target) as unknown as DiscordSocket);
    const socket = factory(url);
    this.dispatchPending();
    await new Promise<void>((resolve, reject) => {
      let heartbeat: ReturnType<typeof setInterval> | undefined;
      let heartbeatAck = true;
      let settled = false;
      const done = (error?: Error) => {
        if (settled) return;
        settled = true;
        if (heartbeat) clearInterval(heartbeat);
        signal.removeEventListener("abort", onAbort);
        if (error) reject(error); else resolve();
      };
      const send = (op: number, d: unknown) => socket.send(JSON.stringify({ op, d }));
      const identifyOrResume = () => {
        if (this.sessionId && this.sequence !== null) {
          send(6, { token: this.options.botToken, session_id: this.sessionId, seq: this.sequence });
        } else {
          send(2, {
            token: this.options.botToken,
            intents: DISCORD_INTENTS,
            properties: { os: process.platform, browser: "vectora-bot", device: "vectora-bot" },
          });
        }
      };
      const onAbort = () => { socket.close(1000, "shutdown"); done(); };
      signal.addEventListener("abort", onAbort, { once: true });
      socket.addEventListener("message", (event) => {
        try {
          const text = typeof event.data === "string"
            ? event.data : Buffer.from(event.data as ArrayBuffer).toString("utf8");
          if (text.length > 1024 * 1024) throw new Error("frame grande demais");
          const frame = frameSchema.parse(JSON.parse(text));
          if (typeof frame.s === "number") this.sequence = frame.s;
          if (frame.op === 10) {
            const interval = Number((frame.d as { heartbeat_interval?: number })?.heartbeat_interval);
            if (!Number.isFinite(interval) || interval < 1000) throw new Error("heartbeat inválido");
            const jitter = (this.options.random ?? Math.random)();
            const first = setTimeout(() => {
              send(1, this.sequence);
              heartbeat = setInterval(() => {
                if (!heartbeatAck) {
                  socket.close(4000, "heartbeat ack ausente");
                  done(new Error("Discord heartbeat sem ACK"));
                  return;
                }
                heartbeatAck = false;
                send(1, this.sequence);
              }, interval);
              heartbeat.unref?.();
            }, interval * jitter);
            first.unref?.();
            identifyOrResume();
          } else if (frame.op === 11) heartbeatAck = true;
          else if (frame.op === 1) send(1, this.sequence);
          else if (frame.op === 7) {
            socket.close(4000, "reconnect solicitado");
            done();
          } else if (frame.op === 9) {
            const resumable = frame.d === true;
            if (!resumable) {
              this.sessionId = undefined;
              this.resumeUrl = undefined;
              this.sequence = null;
            }
            socket.close(4000, "sessão inválida");
            done();
          } else if (frame.op === 0 && frame.t) {
            this.handleDispatch(frame.t, frame.d);
          }
        } catch (error) {
          this.log(`Discord: frame inválido (${error instanceof Error ? error.message : "erro"})`);
        }
      });
      socket.addEventListener("close", (event) => {
        if ([4004, 4010, 4011, 4012, 4013, 4014].includes(event.code ?? 0)) {
          done(new Error(`Discord Gateway fechou com código fatal ${event.code}`));
        } else done();
      });
      socket.addEventListener("error", () => done(new Error("Discord WebSocket falhou")));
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
        if (error instanceof Error && /código fatal/.test(error.message)) throw error;
        this.log(`Discord desconectado (${error instanceof Error ? error.message : "erro"}); reconectando em ${backoff}ms`);
        await sleep(backoff, signal);
        backoff = Math.min(backoff * 2, 30_000);
      }
    }
    await this.drain();
  }

  private handleDispatch(type: string, data: unknown): void {
    if (type === "READY" || type === "RESUMED") {
      this.options.onHealth?.("connected");
      const ready = data as {
        session_id?: string; resume_gateway_url?: string; user?: { id?: string };
      };
      this.sessionId = ready.session_id;
      this.resumeUrl = ready.resume_gateway_url;
      this.botUserId = ready.user?.id;
      this.dispatchPending();
      return;
    }
    if (type !== "MESSAGE_CREATE" && type !== "INTERACTION_CREATE") return;
    const payload = data as Record<string, unknown>;
    const id = String(payload.id ?? "");
    if (!id) return;
    this.claim(`${type}:${id}`, type, payload);
    this.dispatchPending();
  }

  private claim(id: string, type: string, payload: Record<string, unknown>): void {
    const db = this.options.store.db;
    db.exec("BEGIN IMMEDIATE");
    try {
      const inserted = db.prepare("INSERT OR IGNORE INTO discord_seen(id,created_at) VALUES (?,?)")
        .run(id, this.now());
      if (inserted.changes) {
        db.prepare("INSERT OR IGNORE INTO discord_inbox(id,event,created_at) VALUES (?,?,?)")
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
    for (const row of dueInboxRows(db, "discord_inbox", "id", this.now())) {
      const id = String(row.key);
      if (this.dispatching.has(id) || this.inFlight.size >= 4) continue;
      let parsed: { type: string; payload: Record<string, unknown> };
      try {
        parsed = JSON.parse(row.event) as { type: string; payload: Record<string, unknown> };
      } catch (error) {
        if (failInboxRow(db, "discord_inbox", "id", id, this.now(), error))
          this.log(`Discord: evento ${id} foi para a dead-letter da inbox`);
        continue;
      }
      this.dispatching.add(id);
      const task = this.dispatch(parsed.type, parsed.payload);
      void task.then(
        () => deleteInboxRow(db, "discord_inbox", "id", id),
        (error: unknown) => {
          if (failInboxRow(db, "discord_inbox", "id", id, this.now(), error))
            this.log(`Discord: evento ${id} foi para a dead-letter da inbox`);
          else this.log(`Discord: evento segue na inbox para replay (${error instanceof Error ? error.message : "erro"})`);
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
    if (type === "INTERACTION_CREATE") return this.dispatchInteraction(payload);
    const author = payload.author as { id?: string; bot?: boolean } | undefined;
    const user = author?.id ?? "";
    const channel = String(payload.channel_id ?? "");
    const guild = payload.guild_id ? String(payload.guild_id) : undefined;
    let text = String(payload.content ?? "").trim();
    if (!user || author?.bot || user === this.botUserId || !channel || !text) return;
    if (!this.authorized(user, channel, guild)) return;
    if (guild) {
      const mentions = payload.mentions as Array<{ id?: string }> | undefined;
      if (!this.botUserId || !mentions?.some((mention) => mention.id === this.botUserId)) return;
      text = text.replaceAll(`<@${this.botUserId}>`, "").replaceAll(`<@!${this.botUserId}>`, "").trim();
      if (!text) return;
    }
    const identity: ChannelIdentity = {
      channel: "discord", operator: this.options.operator, user,
      thread: `${channel}:${guild ?? ""}`,
    };
    await this.enqueue(sessionKey(identity), () => this.handlers!.receive({
      ...identity, id: `${channel}:${String(payload.id)}`, text,
    }));
  }

  private async dispatchInteraction(payload: Record<string, unknown>): Promise<void> {
    const data = payload.data as { custom_id?: string } | undefined;
    const match = /^vectora:(accept|decline):([A-Za-z0-9_-]{16,64})$/.exec(data?.custom_id ?? "");
    const member = payload.member as { user?: { id?: string } } | undefined;
    const user = member?.user?.id ?? (payload.user as { id?: string } | undefined)?.id ?? "";
    if (!match || !this.allowedUsers.has(user)) return;
    const row = this.options.store.db.prepare("SELECT * FROM discord_approvals WHERE token=?")
      .get(match[2]!) as ApprovalRow | undefined;
    if (!row || row.user_id !== user) return;
    const identity = JSON.parse(row.identity) as ChannelIdentity;
    await this.enqueue(sessionKey(identity), async () => {
      if (row.used_at !== null || row.expires_at <= this.now()) return;
      const claim = this.options.store.db.prepare(
        "UPDATE discord_approvals SET used_at=? WHERE token=? AND used_at IS NULL AND expires_at>?",
      ).run(this.now(), match[2]!, this.now());
      if (!claim.changes) return;
      await this.handlers!.approve({
        ...identity, turnId: row.turn_id, bindingDigest: row.binding_digest,
        approved: match[1] === "accept",
      });
    });
    const interactionId = String(payload.id ?? "");
    const interactionToken = String(payload.token ?? "");
    if (interactionId && interactionToken) {
      await this.api(`/interactions/${interactionId}/${encodeURIComponent(interactionToken)}/callback`, {
        method: "POST", body: JSON.stringify({ type: 6 }),
      }).catch(() => undefined);
    }
  }

  async send(identity: ChannelIdentity, text: string, deliveryId?: string): Promise<void> {
    const [channel] = identity.thread.split(":");
    const chunks = textChunks(text.trim() ? text : "(resposta vazia)", 1900);
    for (const [index, chunk] of chunks.entries()) {
      if (deliveryId && this.recordedDelivery(deliveryId, index)) continue;
      const sent = await this.api(`/channels/${channel}/messages`, {
        method: "POST",
        body: JSON.stringify({ content: chunk, allowed_mentions: { parse: [] } }),
      }) as { id?: string };
      if (deliveryId) this.recordDelivery(deliveryId, index, sent.id ?? null);
    }
  }

  async requestApproval(
    identity: ChannelIdentity,
    turnId: string,
    request: ApprovalRequest,
    argumentsValue: unknown,
  ): Promise<void> {
    const [channel, guild] = identity.thread.split(":");
    let destination = channel!;
    if (guild && !this.allowedChannels.has(channel!)) {
      const dm = await this.api("/users/@me/channels", {
        method: "POST", body: JSON.stringify({ recipient_id: identity.user }),
      }) as { id?: string };
      if (dm.id) destination = dm.id;
    }
    const token = randomBytes(18).toString("base64url");
    const db = this.options.store.db;
    db.prepare("DELETE FROM discord_approvals WHERE turn_id=? AND binding_digest=? AND used_at IS NULL")
      .run(turnId, request.binding_digest);
    db.prepare(`INSERT INTO discord_approvals
      (token,identity,turn_id,binding_digest,user_id,channel_id,expires_at)
      VALUES (?,?,?,?,?,?,?)`)
      .run(token, JSON.stringify(identity), turnId, request.binding_digest, identity.user,
        destination, this.now() + (this.options.approvalTtlMs ?? 300_000));
    const details = JSON.stringify({ tool: request.tool_name, arguments: argumentsValue }, null, 2) ?? "";
    const chunks = textChunks(`Aprovar a execução?\n\n\`\`\`\n${details}\n\`\`\``, 1900);
    for (const [index, chunk] of chunks.entries()) {
      const last = index === chunks.length - 1;
      await this.api(`/channels/${destination}/messages`, {
        method: "POST",
        body: JSON.stringify({
          content: chunk,
          allowed_mentions: { parse: [] },
          ...(last ? { components: [{ type: 1, components: [
            { type: 2, style: 3, label: "Aprovar", custom_id: `vectora:accept:${token}` },
            { type: 2, style: 4, label: "Recusar", custom_id: `vectora:decline:${token}` },
          ] }] } : {}),
        }),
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
      "SELECT 1 FROM discord_deliveries WHERE delivery_id=? AND chunk_index=?",
    ).get(deliveryId, index));
  }
  private recordDelivery(deliveryId: string, index: number, messageId: string | null): void {
    this.options.store.db.prepare(
      "INSERT OR IGNORE INTO discord_deliveries(delivery_id,chunk_index,message_id) VALUES (?,?,?)",
    ).run(deliveryId, index, messageId);
  }
  private prune(): void {
    const db = this.options.store.db;
    db.prepare("DELETE FROM discord_seen WHERE created_at<? AND id NOT IN (SELECT id FROM discord_inbox)")
      .run(this.now() - 7 * 86_400_000);
    db.prepare("DELETE FROM discord_approvals WHERE expires_at<?").run(this.now() - 86_400_000);
    db.prepare(`DELETE FROM discord_deliveries WHERE rowid NOT IN
      (SELECT rowid FROM discord_deliveries ORDER BY rowid DESC LIMIT 2000)`).run();
  }
}
