import { randomUUID } from "node:crypto";
import type { SessionStore } from "./session-store.js";

export type ConnectionState = "initializing" | "connected" | "reconnecting" | "disconnected";
export const HEALTH_TTL = 30_000;

/** Publish process and connection evidence to the shared host database. */
export function reportChannelHealth(store: SessionStore, channel: string, probe?: () => boolean) {
  const id = randomUUID();
  let state: ConnectionState = "initializing";
  const write = () => {
    let engine = "unknown";
    if (probe) { try { engine = probe() ? "running" : "unavailable"; } catch { engine = "unavailable"; } }
    store.db.prepare(`INSERT INTO host_health(id,channel,state,measured_at,engine_state)
      VALUES (?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET state=excluded.state,
      measured_at=excluded.measured_at,engine_state=excluded.engine_state`)
      .run(id, channel, state, Date.now(), engine);
  };
  write();
  const timer = setInterval(() => { try { write(); } catch { /* next heartbeat retries */ } }, 10_000);
  timer.unref();
  return {
    connection(next: ConnectionState) { state = next; write(); },
    stop() { clearInterval(timer); store.db.prepare("DELETE FROM host_health WHERE id=?").run(id); },
  };
}

export function readPanelHealth(store: SessionStore, now: number) {
  const rows = store.db.prepare("SELECT channel,state,measured_at,engine_state FROM host_health ORDER BY measured_at DESC")
    .all() as { channel: string; state: ConnectionState; measured_at: number; engine_state: string }[];
  const channels = ["github", "whatsapp", "slack", "discord", "telegram"].map(channel => {
    const row = rows.find(r => r.channel === channel);
    const fresh = !!row && now - row.measured_at <= HEALTH_TTL;
    return { channel, process: fresh ? "running" : "unknown",
      connection: fresh ? row.state : "unknown", measuredAt: row?.measured_at ?? null, ttl: HEALTH_TTL,
      collection: { state: !row ? "missing" : fresh ? "fresh" : "stale",
        source: "channel_heartbeat", measuredAt: row?.measured_at ?? null, ttl: HEALTH_TTL } };
  });
  const queue = store.db.prepare(`SELECT count(*) AS n, min(created_at) AS oldest,
    sum(CASE WHEN created_at IS NULL THEN 1 ELSE 0 END) AS unknown
    FROM host_outbox WHERE delivered=0`).get();
  const last = store.db.prepare("SELECT max(created_at) AS at FROM host_turns WHERE status='completed'").get();
  const oldestAt = Number(queue?.unknown ?? 0) ? null : queue?.oldest ?? null;
  return { channels, queue: { size: Number(queue?.n ?? 0), oldestAt,
    ageMs: oldestAt === null ? null : Math.max(0, now - Number(oldestAt)),
    unknownTimestamp: Number(queue?.unknown ?? 0) > 0,
    collection: { state: "fresh", source: "host_outbox", measuredAt: now, ttl: HEALTH_TTL } },
    lastCompletedTurnStartedAt: last?.at ?? null, measuredAt: now,
    engine: { state: rows.some(r => now - r.measured_at <= HEALTH_TTL && r.engine_state === "running")
      ? "running" : rows.some(r => now - r.measured_at <= HEALTH_TTL && r.engine_state === "unavailable")
        ? "unavailable" : "unknown", source: "native_contract_probe" } };
}
