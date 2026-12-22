import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { handleReview, parseReviewInput, reviewKey, type ReviewHost, type ReviewInput } from "./review.js";

const LEASE_MS = 60_000;
export const MAX_REVIEW_ATTEMPTS = 8;
const REVIEW_TIMEOUT_MS = 8 * 60_000;

/** Durable delivery queue. GitHub can acknowledge delivery before inference finishes. */
export class SqliteReviewQueue {
  constructor(private readonly db: DatabaseSync, private readonly now = Date.now) {
    db.exec(`CREATE TABLE IF NOT EXISTS vectora_bot_review_jobs (
      job_key TEXT PRIMARY KEY, input TEXT NOT NULL, state TEXT NOT NULL DEFAULT 'pending',
      attempts INTEGER NOT NULL DEFAULT 0, available_at INTEGER NOT NULL,
      owner TEXT, lease_until INTEGER NOT NULL DEFAULT 0, error TEXT
    )`);
    db.exec(`CREATE TABLE IF NOT EXISTS vectora_bot_reviews (
      review_key TEXT PRIMARY KEY, delivery_id TEXT NOT NULL,
      owner TEXT, lease_until INTEGER NOT NULL DEFAULT 0, receipt TEXT)`);
    const columns = db.prepare("PRAGMA table_info(vectora_bot_review_jobs)").all();
    if (!columns.some((column) => column.name === "created_at"))
      db.exec("ALTER TABLE vectora_bot_review_jobs ADD COLUMN created_at INTEGER NOT NULL DEFAULT 0");
  }

  enqueue(value: ReviewInput): string {
    const input = parseReviewInput(value);
    const key = reviewKey(input);
    // Re-enqueue revive job failed (nova entrega/menção pede de novo);
    // done/pending/running seguem idempotentes.
    this.db.prepare(`INSERT INTO vectora_bot_review_jobs(job_key,input,available_at,created_at)
      VALUES (?,?,?,?) ON CONFLICT(job_key) DO UPDATE SET
        state='pending',attempts=0,available_at=excluded.available_at,
        owner=NULL,lease_until=0,error=NULL
      WHERE vectora_bot_review_jobs.state='failed'`)
      .run(key, JSON.stringify(input), this.now(), this.now());
    return key;
  }

  exists(value: ReviewInput): boolean {
    const key = reviewKey(parseReviewInput(value));
    return Boolean(this.db.prepare(
      "SELECT 1 FROM vectora_bot_review_jobs WHERE job_key=?").get(key));
  }

  /** Reviews enfileirados nas últimas 24h para o repo/instalação (teto de gasto). */
  countRecent(repository: string, installationId: number, sinceMs: number): number {
    const row = this.db.prepare(`SELECT count(*) AS n FROM vectora_bot_review_jobs
      WHERE created_at>=? AND lower(json_extract(input,'$.repository'))=lower(?)
        AND json_extract(input,'$.installationId')=?`)
      .get(sinceMs, repository, installationId);
    return Number(row?.n ?? 0);
  }

  status(key: string): { status: string; receipt?: { url: string } } | null {
    if (!/^[a-f0-9]{64}$/.test(key)) return null;
    const row = this.db.prepare(`SELECT j.state, r.receipt FROM vectora_bot_review_jobs j
      LEFT JOIN vectora_bot_reviews r ON r.review_key=j.job_key WHERE j.job_key=?`).get(key) as
      { state: string; receipt: string | null } | undefined;
    if (!row) return null;
    return { status: row.state, ...(row.state === "done" && row.receipt
      ? { receipt: JSON.parse(row.receipt) as { url: string } } : {}) };
  }

  claim(): { key: string; owner: string; input: ReviewInput; attempts: number } | null {
    const owner = randomUUID();
    const now = this.now();
    // Teto de tentativas também no claim: job estourado vira failed em
    // vez de ser reivindicado para sempre após lease expirado.
    this.db.prepare(`UPDATE vectora_bot_review_jobs SET state='failed',owner=NULL,lease_until=0,
      error=COALESCE(error,'attempts_exhausted')
      WHERE attempts>=? AND ((state='pending' AND available_at<=?)
        OR (state='running' AND lease_until<=?))`)
      .run(MAX_REVIEW_ATTEMPTS, now, now);
    const row = this.db.prepare(`UPDATE vectora_bot_review_jobs
      SET state='running', owner=?, lease_until=?, attempts=attempts+1
      WHERE job_key=(SELECT job_key FROM vectora_bot_review_jobs
        WHERE attempts<? AND ((state='pending' AND available_at<=?)
          OR (state='running' AND lease_until<=?))
        ORDER BY available_at, job_key LIMIT 1)
      RETURNING job_key,input,attempts`).get(owner, now + LEASE_MS, MAX_REVIEW_ATTEMPTS, now, now) as
      { job_key: string; input: string; attempts: number } | undefined;
    if (!row) return null;
    return { key: row.job_key, owner, input: parseReviewInput(JSON.parse(row.input)), attempts: row.attempts };
  }

  renew(key: string, owner: string): boolean {
    const now = this.now();
    return this.db.prepare(`UPDATE vectora_bot_review_jobs SET lease_until=?
      WHERE job_key=? AND owner=? AND state='running' AND lease_until>?`)
      .run(now + LEASE_MS, key, owner, now).changes === 1;
  }

  finish(key: string, owner: string, state: "done" | "pending" | "failed", delay = 0, error: string | null = null): void {
    this.db.prepare(`UPDATE vectora_bot_review_jobs SET state=?,available_at=?,error=?,owner=NULL,lease_until=0
      WHERE job_key=? AND owner=? AND state='running' AND lease_until>?`)
      .run(state, this.now() + delay, error, key, owner, this.now());
  }
}

/** One worker per process; leases also permit multiple processes and crash recovery. */
export function startReviewWorker(queue: SqliteReviewQueue, host: ReviewHost): () => Promise<void> {
  const controller = new AbortController();
  let active: Promise<void> | undefined;
  const tick = () => {
    if (active || controller.signal.aborted) return;
    active = (async () => {
      const job = queue.claim();
      if (!job) return;
      const local = new AbortController();
      const abort = () => local.abort();
      controller.signal.addEventListener("abort", abort, { once: true });
      const heartbeat = setInterval(() => {
        try { if (!queue.renew(job.key, job.owner)) abort(); } catch { abort(); }
      }, LEASE_MS / 3);
      heartbeat.unref();
      const timeout = setTimeout(abort, REVIEW_TIMEOUT_MS);
      timeout.unref();
      try {
        const request = new Request("http://localhost/review", {
          method: "POST", body: JSON.stringify(job.input), signal: local.signal,
        });
        const response = await handleReview(request, {
          authenticate: async () => true,
          resolveTarget: (input) => host.resolveTarget(input),
          runReview: (target, signal) => host.runReview(target, signal),
          publishOnce: (input, result, key) => host.publishOnce(input, result, key),
          store: host.store,
        });
        if (response.status === 200) queue.finish(job.key, job.owner, "done");
        else {
          const result = await response.json() as { error?: string };
          const retry = response.status >= 500 || response.status === 202 || result.error === "lease_lost";
          queue.finish(job.key, job.owner, retry && job.attempts < MAX_REVIEW_ATTEMPTS ? "pending" : "failed",
            Math.min(300_000, 1000 * 2 ** Math.min(job.attempts, 8)), result.error ?? "review_unavailable");
        }
      } catch {
        queue.finish(job.key, job.owner, job.attempts < MAX_REVIEW_ATTEMPTS ? "pending" : "failed",
          5000, "worker_failed");
      } finally {
        clearInterval(heartbeat);
        clearTimeout(timeout);
        controller.signal.removeEventListener("abort", abort);
      }
    })().catch(() => { /* Database failures leave jobs available after lease expiry. */ })
      .finally(() => { active = undefined; });
  };
  const timer = setInterval(tick, 1000);
  timer.unref();
  tick();
  return async () => {
    clearInterval(timer);
    controller.abort();
    await active;
  };
}
