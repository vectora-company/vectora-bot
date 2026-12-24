import { createHash, randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { sessionKey, type ChannelIdentity, type ChannelMessage } from "./channel.js";
import type { ChatRequest, DurableToolPolicyState, ModelToolLoopState, RunLifecycle, ChatCompletion } from "./engine-contract.js";

export interface Checkpoint {
  run: RunLifecycle;
  loop: ModelToolLoopState;
  policy: DurableToolPolicyState;
  messages: ChatRequest["messages"];
  completion?: ChatCompletion;
}
export type TurnStatus = "queued" | "running" | "approval" | "executing" | "completed" | "cancelled" | "recovery";
export interface StoredTurn {
  id: string;
  status: TurnStatus;
  checkpoint: Checkpoint | null;
  response: string | null;
}
type TurnRow = { id: string; status: TurnStatus; checkpoint: string | null; response: string | null };
const decode = (row: TurnRow): StoredTurn => ({
  ...row, checkpoint: row.checkpoint ? JSON.parse(row.checkpoint) as Checkpoint : null,
});
export const LEASE_MS = 60_000;

/** Tetos de gasto além da sessão: por usuário, canal e operador. */
export interface ScopeLimits {
  messagesPerMinutePerUser?: number;
  turnsPerDayPerUser?: number;
  turnsPerDayPerChannel?: number;
  turnsPerDayPerOperator?: number;
}

/** One operator database, shared with the Engine policy ledger. */
export class SessionStore {
  readonly db: DatabaseSync;
  constructor(readonly path: string) {
    if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    this.db = new DatabaseSync(path);
    this.db.exec(`PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;
      CREATE TABLE IF NOT EXISTS host_sessions (
        id TEXT PRIMARY KEY, history TEXT NOT NULL DEFAULT '[]', lease TEXT, expires INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS host_turns (
        id TEXT PRIMARY KEY, session TEXT NOT NULL, message_id TEXT NOT NULL,
        status TEXT NOT NULL, input_hash TEXT NOT NULL, checkpoint TEXT, response TEXT, UNIQUE(session,message_id));
      CREATE TABLE IF NOT EXISTS host_notes (
        session TEXT NOT NULL, call_id TEXT NOT NULL, text TEXT NOT NULL, PRIMARY KEY(session,call_id));
      CREATE TABLE IF NOT EXISTS host_outbox (
        turn_id TEXT PRIMARY KEY, session TEXT NOT NULL, text TEXT NOT NULL, delivered INTEGER NOT NULL DEFAULT 0);`);
    const version = Number(this.db.prepare("PRAGMA user_version").get()?.user_version ?? 0);
    if (version > 6) { this.db.close(); throw new Error("Schema do host mais novo que o suportado"); }
    if (version < 4) this.transaction(() => {
      const columns = this.db.prepare("PRAGMA table_info(host_turns)").all();
      if (!columns.some((column) => column.name === "approval_presented_at"))
        this.db.exec("ALTER TABLE host_turns ADD COLUMN approval_presented_at INTEGER");
      this.db.exec("PRAGMA user_version=5");
    });
    if (version < 5) this.transaction(() => {
      this.db.exec(`CREATE TABLE IF NOT EXISTS host_usage (
        id INTEGER PRIMARY KEY AUTOINCREMENT, turn_id TEXT NOT NULL, session TEXT NOT NULL,
        operator TEXT NOT NULL DEFAULT '', channel TEXT NOT NULL DEFAULT '',
        user_id TEXT NOT NULL DEFAULT '', model TEXT NOT NULL DEFAULT '',
        input_tokens INTEGER NOT NULL DEFAULT 0, output_tokens INTEGER NOT NULL DEFAULT 0,
        total_tokens INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL DEFAULT 0)`);
      const noteColumns = this.db.prepare("PRAGMA table_info(host_notes)").all();
      for (const column of ["operator", "channel", "user_id", "embedding"])
        if (!noteColumns.some((c) => c.name === column))
          this.db.exec(`ALTER TABLE host_notes ADD COLUMN ${column} TEXT`);
      const rows = this.db.prepare(
        "SELECT session,call_id FROM host_notes WHERE operator IS NULL").all() as
        { session: string; call_id: string }[];
      for (const row of rows) {
        try {
          const parts = JSON.parse(row.session) as unknown;
          if (Array.isArray(parts) && parts.length === 4)
            this.db.prepare("UPDATE host_notes SET operator=?,channel=?,user_id=? WHERE session=? AND call_id=?")
              .run(String(parts[0]), String(parts[1]), String(parts[2]), row.session, row.call_id);
        } catch { /* nota de sessão desconhecida fica só na sessão */ }
      }
      this.db.exec("PRAGMA user_version=5");
    });
    if (version < 1) this.transaction(() => {
      const columns = this.db.prepare("PRAGMA table_info(host_turns)").all();
      if (!columns.some((column) => column.name === "message")) this.db.exec("ALTER TABLE host_turns ADD COLUMN message TEXT");
      this.db.exec("PRAGMA user_version=5");
    });
    if (version < 3) this.transaction(() => {
      const columns = this.db.prepare("PRAGMA table_info(host_turns)").all();
      for (const column of ["operator", "channel", "user_id"])
        if (!columns.some((c) => c.name === column))
          this.db.exec(`ALTER TABLE host_turns ADD COLUMN ${column} TEXT NOT NULL DEFAULT ''`);
      // Backfill a partir da chave de sessão JSON [operador, canal, usuário, thread].
      const rows = this.db.prepare(
        "SELECT id,session FROM host_turns WHERE operator=''").all() as { id: string; session: string }[];
      for (const row of rows) {
        try {
          const parts = JSON.parse(row.session) as unknown;
          if (Array.isArray(parts) && parts.length === 4)
            this.db.prepare("UPDATE host_turns SET operator=?,channel=?,user_id=? WHERE id=?")
              .run(String(parts[0]), String(parts[1]), String(parts[2]), row.id);
        } catch { /* sessão desconhecida fica fora dos tetos por escopo */ }
      }
      this.db.exec("PRAGMA user_version=5");
    });
    if (version < 2) this.transaction(() => {
      const columns = this.db.prepare("PRAGMA table_info(host_turns)").all();
      if (!columns.some((column) => column.name === "created_at"))
        this.db.exec("ALTER TABLE host_turns ADD COLUMN created_at INTEGER NOT NULL DEFAULT 0");
      this.db.exec("PRAGMA user_version=5");
    });
    if (version < 6) this.transaction(() => {
      const columns = this.db.prepare("PRAGMA table_info(host_outbox)").all();
      if (!columns.some(c => c.name === "created_at")) this.db.exec("ALTER TABLE host_outbox ADD COLUMN created_at INTEGER");
      this.db.exec(`CREATE TABLE IF NOT EXISTS host_health (
        id TEXT PRIMARY KEY, channel TEXT NOT NULL, state TEXT NOT NULL, measured_at INTEGER NOT NULL,
        engine_state TEXT NOT NULL DEFAULT 'unknown')`);
      this.db.exec("PRAGMA user_version=6");
    });
  }
  close() { this.db.close(); }
  /** Identidades com sessão persistida, para um adapter retomar entregas
   * e aprovações pendentes após reinício sem conhecer as sessões. */
  listIdentities(filter: { channel?: string; operator?: string } = {}): ChannelIdentity[] {
    const rows = this.db.prepare("SELECT id FROM host_sessions ORDER BY rowid").all() as { id: string }[];
    const identities: ChannelIdentity[] = [];
    for (const row of rows) {
      try {
        const parts = JSON.parse(row.id) as unknown;
        if (!Array.isArray(parts) || parts.length !== 4 || parts.some((p) => typeof p !== "string" || !p)) continue;
        const [operator, channel, user, thread] = parts as string[];
        if (filter.channel && channel !== filter.channel) continue;
        if (filter.operator && operator !== filter.operator) continue;
        identities.push({ operator: operator!, channel: channel!, user: user!, thread: thread! });
      } catch { /* Sessão de formato desconhecido não é retomável. */ }
    }
    return identities;
  }
  private transaction<T>(fn: () => T): T {
    this.db.exec("BEGIN IMMEDIATE");
    try { const result = fn(); this.db.exec("COMMIT"); return result; }
    catch (error) { try { this.db.exec("ROLLBACK"); } catch { /* SQLite may have rolled back already. */ } throw error; }
  }
  private assertLease(session: string, lease: string) {
    const row = this.db.prepare("SELECT lease,expires FROM host_sessions WHERE id=?").get(session);
    if (!row || row.lease !== lease || Number(row.expires) <= Date.now()) throw new Error("Lease expirou");
  }
  getTurn(session: string, id: string): StoredTurn | null {
    const row = this.db.prepare("SELECT id,status,checkpoint,response FROM host_turns WHERE session=? AND id=?")
      .get(session, id) as TurnRow | undefined;
    return row ? decode(row) : null;
  }
  claimMessage(message: ChannelMessage, messagesPerMinute = 30, turnsPerDay = 0,
    scopeLimits: ScopeLimits = {}): { session: string; lease?: string; turn: StoredTurn; history: ChatRequest["messages"] } {
    const session = sessionKey(message);
    if (!message.id.trim() || !message.text.trim() || message.text.length > 64_000) throw new Error("Mensagem inválida");
    return this.transaction(() => {
      this.db.prepare("INSERT OR IGNORE INTO host_sessions(id) VALUES (?)").run(session);
      const existing = this.db.prepare("SELECT id,status,checkpoint,response,input_hash FROM host_turns WHERE session=? AND message_id=?")
        .get(session, message.id) as TurnRow | undefined;
      const history = JSON.parse(String(this.db.prepare("SELECT history FROM host_sessions WHERE id=?").get(session)?.history)) as ChatRequest["messages"];
      const inputHash = createHash("sha256").update(message.text).digest("hex");
      if (existing) {
        if ((existing as TurnRow & { input_hash: string }).input_hash !== inputHash)
          throw new Error("Identificador de mensagem reutilizado com outro conteúdo");
        return { session, turn: decode(existing), history };
      }
      if (!Number.isSafeInteger(messagesPerMinute) || messagesPerMinute < 1)
        throw new Error("Limite de mensagens inválido");
      const recent = this.db.prepare("SELECT count(*) AS n FROM host_turns WHERE session=? AND created_at>?")
        .get(session, Date.now() - 60_000);
      if (Number(recent?.n) >= messagesPerMinute) throw new Error("Limite de mensagens excedido");
      if (turnsPerDay !== 0) {
        if (!Number.isSafeInteger(turnsPerDay) || turnsPerDay < 1)
          throw new Error("Orçamento diário inválido");
        const today = this.db.prepare("SELECT count(*) AS n FROM host_turns WHERE session=? AND created_at>?")
          .get(session, Date.now() - 86_400_000);
        if (Number(today?.n) >= turnsPerDay)
          throw new Error("Orçamento diário de turnos excedido para esta sessão");
      }
      // Tetos por escopo: trocar de thread/canal não fura o orçamento do
      // usuário, do canal nem do operador que paga o modelo.
      const scopeChecks: [number | undefined, string, unknown[], string][] = [
        [scopeLimits.messagesPerMinutePerUser,
          "SELECT count(*) AS n FROM host_turns WHERE operator=? AND channel=? AND user_id=? AND created_at>?",
          [message.operator, message.channel, message.user, Date.now() - 60_000],
          "Limite de mensagens excedido para este usuário"],
        [scopeLimits.turnsPerDayPerUser,
          "SELECT count(*) AS n FROM host_turns WHERE operator=? AND channel=? AND user_id=? AND created_at>?",
          [message.operator, message.channel, message.user, Date.now() - 86_400_000],
          "Orçamento diário de turnos excedido para este usuário"],
        [scopeLimits.turnsPerDayPerChannel,
          "SELECT count(*) AS n FROM host_turns WHERE operator=? AND channel=? AND created_at>?",
          [message.operator, message.channel, Date.now() - 86_400_000],
          "Orçamento diário de turnos excedido para este canal"],
        [scopeLimits.turnsPerDayPerOperator,
          "SELECT count(*) AS n FROM host_turns WHERE operator=? AND created_at>?",
          [message.operator, Date.now() - 86_400_000],
          "Orçamento diário de turnos excedido para este operador"],
      ];
      for (const [limit, sql, params, messageText] of scopeChecks) {
        if (limit === undefined || limit === 0) continue;
        if (!Number.isSafeInteger(limit) || limit < 1) throw new Error("Orçamento por escopo inválido");
        const row = this.db.prepare(sql).get(...(params as never[]));
        if (Number(row?.n) >= limit) throw new Error(messageText);
      }
      const active = this.db.prepare("SELECT id,status FROM host_turns WHERE session=? AND status IN ('queued','running','approval','executing','recovery') LIMIT 1")
        .get(session);
      const id = randomUUID();
      if (active) {
        this.db.prepare("INSERT INTO host_turns(id,session,message_id,input_hash,status,message,created_at,operator,channel,user_id) VALUES (?,?,?,?,'queued',?,?,?,?,?)")
          .run(id, session, message.id, inputHash, JSON.stringify(message), Date.now(),
            message.operator, message.channel, message.user);
        return { session, turn: { id, status: "queued", checkpoint: null, response: null }, history };
      }
      const lease = this.acquire(session);
      this.db.prepare("INSERT INTO host_turns(id,session,message_id,input_hash,status,message,created_at,operator,channel,user_id) VALUES (?,?,?,?,'running',?,?,?,?,?)")
        .run(id, session, message.id, inputHash, JSON.stringify(message), Date.now(),
          message.operator, message.channel, message.user);
      return { session, lease, turn: { id, status: "running", checkpoint: null, response: null }, history };
    });
  }
  claimQueued(session: string): { message: ChannelMessage; lease: string; turn: StoredTurn; history: ChatRequest["messages"] } | null {
    return this.transaction(() => {
      if (this.db.prepare("SELECT 1 FROM host_turns WHERE session=? AND status IN ('running','approval','executing','recovery') LIMIT 1").get(session)) return null;
      const row = this.db.prepare("SELECT id,message FROM host_turns WHERE session=? AND status='queued' ORDER BY rowid LIMIT 1")
        .get(session) as { id: string; message: string } | undefined;
      if (!row) return null;
      const lease = this.acquire(session);
      this.db.prepare("UPDATE host_turns SET status='running' WHERE id=?").run(row.id);
      const history = JSON.parse(String(this.db.prepare("SELECT history FROM host_sessions WHERE id=?").get(session)?.history)) as ChatRequest["messages"];
      return { message: JSON.parse(row.message) as ChannelMessage, lease,
        turn: { id: row.id, status: "running", checkpoint: null, response: null }, history };
    });
  }
  outbox(session: string): { turn_id: string; text: string }[] {
    return this.db.prepare("SELECT turn_id,text FROM host_outbox WHERE session=? AND delivered=0 ORDER BY rowid")
      .all(session) as { turn_id: string; text: string }[];
  }
  /** Enfileira aviso na outbox (idempotente por id). */
  enqueueOutbox(session: string, id: string, text: string): void {
    this.db.prepare("INSERT OR IGNORE INTO host_outbox(turn_id,session,text,created_at) VALUES (?,?,?,?)")
      .run(id, session, text, Date.now());
  }
  /** Turnos em recuperação de uma sessão. */
  recoveryTurns(session: string): StoredTurn[] {
    return (this.db.prepare(
      "SELECT id,status,checkpoint,response FROM host_turns WHERE session=? AND status='recovery'")
      .all(session) as TurnRow[]).map(decode);
  }
  markApprovalPresented(session: string, id: string): void {
    this.db.prepare("UPDATE host_turns SET approval_presented_at=? WHERE session=? AND id=?")
      .run(Date.now(), session, id);
  }
  /** Aprovações pendentes cuja solicitação nunca foi entregue ao canal. */
  unpresentedApprovals(session: string): StoredTurn[] {
    return (this.db.prepare(`SELECT id,status,checkpoint,response FROM host_turns
      WHERE session=? AND status='approval' AND approval_presented_at IS NULL`)
      .all(session) as TurnRow[]).map(decode);
  }
  delivered(session: string, id: string) {
    this.db.prepare("UPDATE host_outbox SET delivered=1 WHERE session=? AND turn_id=?").run(session, id);
  }
  private acquire(session: string): string {
    const lease = randomUUID();
    const changed = this.db.prepare("UPDATE host_sessions SET lease=?,expires=? WHERE id=? AND (lease IS NULL OR expires<=?)")
      .run(lease, Date.now() + LEASE_MS, session, Date.now());
    if (!changed.changes) throw new Error("Sessão em uso");
    return lease;
  }
  pending(session: string): StoredTurn[] {
    return (this.db.prepare("SELECT id,status,checkpoint,response FROM host_turns WHERE session=? AND status='approval'")
      .all(session) as TurnRow[]).map(decode);
  }
  claimRecovery(session: string, id: string): { lease: string; turn: StoredTurn } {
    return this.transaction(() => {
      const turn = this.getTurn(session, id);
      if (!turn || turn.status !== "recovery") throw new Error("Turno não está em recuperação");
      return { lease: this.acquire(session), turn };
    });
  }
  claimApproval(session: string, id: string): { lease: string; turn: StoredTurn } {
    return this.transaction(() => {
      const turn = this.getTurn(session, id);
      if (!turn || turn.status !== "approval" || !turn.checkpoint) throw new Error("Aprovação indisponível");
      return { lease: this.acquire(session), turn };
    });
  }
  renew(session: string, lease: string) {
    this.transaction(() => { this.assertLease(session, lease);
      this.db.prepare("UPDATE host_sessions SET expires=? WHERE id=? AND lease=?").run(Date.now() + LEASE_MS, session, lease); });
  }
  release(session: string, lease: string) {
    this.db.prepare("UPDATE host_sessions SET lease=NULL,expires=0 WHERE id=? AND lease=?").run(session, lease);
  }
  save(session: string, lease: string, id: string, status: TurnStatus, checkpoint: Checkpoint | null, response: string | null = null) {
    this.transaction(() => {
      this.assertLease(session, lease);
      this.db.prepare(`UPDATE host_turns SET status=?,checkpoint=?,response=?,
        approval_presented_at=CASE WHEN ?='approval' THEN approval_presented_at ELSE NULL END
        WHERE id=? AND session=?`)
        .run(status, checkpoint ? JSON.stringify(checkpoint) : null, response, status, id, session);
      if (status === "completed" && checkpoint) {
        // Trim whole user turns so assistant tool calls never lose their results.
        const messages = [...checkpoint.messages];
        while (messages.length > 100 || Buffer.byteLength(JSON.stringify(messages)) > 1_000_000) {
          const next = messages.findIndex((m, index) => index > 0 && typeof m === "object" && m !== null && !Array.isArray(m) && m.role === "user");
          if (next < 0) { messages.length = 0; break; }
          messages.splice(0, next);
        }
        this.db.prepare("UPDATE host_sessions SET history=? WHERE id=?").run(JSON.stringify(messages), session);
      }
      if (response !== null) this.db.prepare("INSERT OR IGNORE INTO host_outbox(turn_id,session,text,created_at) VALUES (?,?,?,?)")
        .run(id, session, response, Date.now());
    });
  }
  saveNote(session: string, lease: string, callId: string, text: string) {
    this.transaction(() => { this.assertLease(session, lease);
      const previous = this.db.prepare("SELECT text FROM host_notes WHERE session=? AND call_id=?").get(session, callId);
      if (previous && previous.text !== text) throw new Error("Conflito de idempotência da nota");
      let operator = "", channel = "", user = "";
      try {
        const parts = JSON.parse(session) as unknown;
        if (Array.isArray(parts) && parts.length === 4)
          [operator, channel, user] = parts.map(String) as [string, string, string];
      } catch { /* sessão opaca */ }
      this.db.prepare(`INSERT INTO host_notes(session,call_id,text,operator,channel,user_id)
        VALUES (?,?,?,?,?,?) ON CONFLICT(session,call_id) DO NOTHING`)
        .run(session, callId, text, operator, channel, user); });
  }
  /** Notas do usuário (todas as threads/canais do operador), recentes primeiro. */
  listNotes(operator: string, user: string, limit = 20): { callId: string; text: string; embedding: number[] | null }[] {
    const rows = this.db.prepare(`SELECT call_id,text,embedding FROM host_notes
      WHERE operator=? AND user_id=? ORDER BY rowid DESC LIMIT ?`)
      .all(operator, user, Math.min(Math.max(limit, 1), 200)) as
      { call_id: string; text: string; embedding: string | null }[];
    return rows.map((row) => ({
      callId: row.call_id, text: row.text,
      embedding: row.embedding ? JSON.parse(row.embedding) as number[] : null,
    }));
  }
  /** Todas as memórias da instância para o settings (sem embeddings). */
  listAllNotes(query = "", limit = 200): { session: string; callId: string; text: string; operator: string; channel: string; user: string }[] {
    const rows = this.db.prepare(`SELECT session,call_id,text,operator,channel,user_id FROM host_notes
      WHERE text LIKE ? ORDER BY rowid DESC LIMIT ?`)
      .all(`%${query}%`, Math.min(Math.max(limit, 1), 500)) as
      { session: string; call_id: string; text: string; operator: string | null; channel: string | null; user_id: string | null }[];
    return rows.map((row) => ({ session: row.session, callId: row.call_id, text: row.text,
      operator: row.operator ?? "", channel: row.channel ?? "", user: row.user_id ?? "" }));
  }
  deleteNote(session: string, callId: string): boolean {
    return Number(this.db.prepare("DELETE FROM host_notes WHERE session=? AND call_id=?")
      .run(session, callId).changes) > 0;
  }
  clearNotes(): number {
    return Number(this.db.prepare("DELETE FROM host_notes").run().changes);
  }
  storageStats(): { schemaVersion: number; tables: { name: string; rows: number }[] } {
    const tables = (this.db.prepare(
      "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
      .all() as { name: string }[]).map(({ name }) => ({
        name,
        rows: Number(this.db.prepare(`SELECT count(*) AS n FROM "${name.replaceAll('"', '""')}"`).get()?.n ?? 0),
      }));
    return { schemaVersion: Number(this.db.prepare("PRAGMA user_version").get()?.user_version ?? 0), tables };
  }
  saveNoteEmbedding(operator: string, user: string, callId: string, embedding: number[]): void {
    this.db.prepare("UPDATE host_notes SET embedding=? WHERE operator=? AND user_id=? AND call_id=?")
      .run(JSON.stringify(embedding), operator, user, callId);
  }
  recordUsage(entry: {
    turnId: string; session: string; operator: string; channel: string; user: string;
    model: string; inputTokens: number; outputTokens: number; totalTokens: number;
  }): void {
    this.db.prepare(`INSERT INTO host_usage(turn_id,session,operator,channel,user_id,model,
      input_tokens,output_tokens,total_tokens,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)`)
      .run(entry.turnId, entry.session, entry.operator, entry.channel, entry.user,
        entry.model, entry.inputTokens, entry.outputTokens, entry.totalTokens, Date.now());
  }
  usageTotals(sinceMs: number, filter: { operator?: string; channel?: string; user?: string } = {}):
    { inputTokens: number; outputTokens: number; totalTokens: number; calls: number } {
    const clauses = ["created_at>=?"];
    const params: (string | number)[] = [sinceMs];
    if (filter.operator) { clauses.push("operator=?"); params.push(filter.operator); }
    if (filter.channel) { clauses.push("channel=?"); params.push(filter.channel); }
    if (filter.user) { clauses.push("user_id=?"); params.push(filter.user); }
    const row = this.db.prepare(`SELECT COALESCE(SUM(input_tokens),0) AS input,
      COALESCE(SUM(output_tokens),0) AS output, COALESCE(SUM(total_tokens),0) AS total,
      count(*) AS calls FROM host_usage WHERE ${clauses.join(" AND ")}`)
      .get(...(params as never[])) as { input: number; output: number; total: number; calls: number };
    return { inputTokens: Number(row.input), outputTokens: Number(row.output),
      totalTokens: Number(row.total), calls: Number(row.calls) };
  }
  /** Expired in-flight work is quarantined. No tool or provider request is replayed. */
  recover(identity: ChannelIdentity): StoredTurn[] {
    const session = sessionKey(identity);
    return this.transaction(() => {
      const row = this.db.prepare("SELECT expires,lease FROM host_sessions WHERE id=?").get(session);
      if (row?.lease && Number(row.expires) > Date.now()) throw new Error("Sessão em uso");
      this.db.prepare("UPDATE host_turns SET status='recovery' WHERE session=? AND status IN ('running','executing')").run(session);
      return (this.db.prepare("SELECT id,status,checkpoint,response FROM host_turns WHERE session=? AND status='recovery'")
        .all(session) as TurnRow[]).map(decode);
    });
  }
  cancelRecovery(identity: ChannelIdentity, id: string) {
    const session = sessionKey(identity);
    this.transaction(() => {
      const lease = this.acquire(session);
      const turn = this.getTurn(session, id);
      if (!turn || turn.status !== "recovery") throw new Error("Turno não está em recuperação");
      if (turn.checkpoint?.loop.pending_results.some((p) => !p.result || p.result.effect_state === "unknown"))
        throw new Error("Reconcilie as ferramentas pendentes antes de cancelar");
      this.db.prepare("UPDATE host_turns SET status='cancelled' WHERE id=? AND session=?").run(id, session);
      this.db.prepare("UPDATE host_sessions SET lease=NULL,expires=0 WHERE id=? AND lease=?").run(session, lease);
    });
  }
}
