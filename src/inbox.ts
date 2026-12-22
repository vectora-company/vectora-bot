// Inbox durável dos canais: tentativas com backoff e dead-letter.
//
// Cada canal tem sua tabela (slack_inbox, telegram_inbox, ...). Este helper
// adiciona as colunas de retry e centraliza a política: parse isolado por
// linha, falha agenda nova tentativa com backoff exponencial e, ao atingir
// o teto, a linha vira dead-letter (fica para inspeção, sai do caminho).
import type { DatabaseSync } from "node:sqlite";

export const INBOX_MAX_ATTEMPTS = 8;
export const INBOX_RETRY_INTERVAL_MS = 30_000;

const TABLES = new Set(["slack_inbox", "discord_inbox", "whatsapp_inbox", "telegram_inbox"]);
const KEYS = new Set(["id", "update_id"]);

function checked(table: string, key: string): void {
  if (!TABLES.has(table) || !KEYS.has(key)) throw new Error("Tabela de inbox desconhecida");
}

/** Adiciona colunas de retry a uma inbox existente (idempotente). */
export function ensureInboxColumns(db: DatabaseSync, table: string): void {
  checked(table, "id");
  const columns = db.prepare(`PRAGMA table_info(${table})`).all();
  const add = (name: string, ddl: string) => {
    if (!columns.some((column) => column.name === name))
      db.exec(`ALTER TABLE ${table} ADD COLUMN ${ddl}`);
  };
  add("attempts", "attempts INTEGER NOT NULL DEFAULT 0");
  add("available_at", "available_at INTEGER NOT NULL DEFAULT 0");
  add("dead", "dead INTEGER NOT NULL DEFAULT 0");
  add("last_error", "last_error TEXT");
}

export interface InboxRow {
  key: string | number;
  event: string;
  attempts: number;
}

/** Linhas prontas para dispatch: fora da dead-letter e do backoff. */
export function dueInboxRows(
  db: DatabaseSync, table: string, key: string, now: number, limit = 100,
): InboxRow[] {
  checked(table, key);
  const order = key === "update_id" ? "update_id" : "created_at,id";
  return db.prepare(
    `SELECT ${key} AS key,event,attempts FROM ${table}
     WHERE dead=0 AND available_at<=? ORDER BY ${order} LIMIT ?`,
  ).all(now, limit) as unknown as InboxRow[];
}

export function deleteInboxRow(db: DatabaseSync, table: string, key: string, value: string | number): void {
  checked(table, key);
  db.prepare(`DELETE FROM ${table} WHERE ${key}=?`).run(value);
}

/**
 * Registra falha de dispatch/parse: incrementa tentativas, agenda backoff
 * (5s, 10s, 20s, ... teto 5min) ou move para dead-letter no teto.
 * Devolve true se a linha morreu.
 */
export function failInboxRow(
  db: DatabaseSync, table: string, key: string, value: string | number,
  now: number, error: unknown,
): boolean {
  checked(table, key);
  const message = (error instanceof Error ? error.message : "erro").slice(0, 500);
  const row = db.prepare(`SELECT attempts FROM ${table} WHERE ${key}=?`).get(value) as
    { attempts: number } | undefined;
  if (!row) return false;
  const attempts = row.attempts + 1;
  if (attempts >= INBOX_MAX_ATTEMPTS) {
    db.prepare(`UPDATE ${table} SET attempts=?,dead=1,last_error=? WHERE ${key}=?`)
      .run(attempts, message, value);
    return true;
  }
  const delay = Math.min(300_000, 5_000 * 2 ** Math.min(attempts - 1, 6));
  db.prepare(`UPDATE ${table} SET attempts=?,available_at=?,last_error=? WHERE ${key}=?`)
    .run(attempts, now + delay, message, value);
  return false;
}

/** Restart do canal retenta já; attempts preservados limitam crash-loop. */
export function resetInboxBackoff(db: DatabaseSync, table: string): void {
  checked(table, "id");
  db.prepare(`UPDATE ${table} SET available_at=0 WHERE dead=0`).run();
}

/** Retry periódico da inbox; devolve a função de parada. */
export function startInboxRetry(dispatch: () => void, intervalMs = INBOX_RETRY_INTERVAL_MS): () => void {
  const timer = setInterval(() => {
    try { dispatch(); } catch { /* próxima rodada tenta de novo */ }
  }, intervalMs);
  timer.unref();
  return () => clearInterval(timer);
}
