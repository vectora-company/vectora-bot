import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import type { ReviewClaim, ReviewReceipt, ReviewStore } from "./review";

/** The host supplies its database connection. Tables are isolated from OpenBot migrations. */
export class SqliteReviewStore implements ReviewStore {
  constructor(private readonly db: DatabaseSync, private readonly now = Date.now) {
    db.exec(`CREATE TABLE IF NOT EXISTS vectora_bot_reviews (
      review_key TEXT PRIMARY KEY,
      delivery_id TEXT NOT NULL,
      owner TEXT,
      lease_until INTEGER NOT NULL DEFAULT 0,
      receipt TEXT
    )`);
  }

  claim(key: string, deliveryId: string, leaseMs: number): ReviewClaim {
    const owner = randomUUID();
    // One atomic statement arbitrates claims across processes.
    const row = this.db.prepare(`INSERT INTO vectora_bot_reviews
      (review_key, delivery_id, owner, lease_until) VALUES (?, ?, ?, ?)
      ON CONFLICT(review_key) DO UPDATE SET owner=excluded.owner, lease_until=excluded.lease_until
      WHERE receipt IS NULL AND (owner IS NULL OR lease_until <= ?)
      RETURNING owner`).get(key, deliveryId, owner, this.now() + leaseMs, this.now()) as
      { owner: string } | undefined;
    if (row) return { kind: "acquired", owner: row.owner };
    const existing = this.db.prepare("SELECT receipt FROM vectora_bot_reviews WHERE review_key=?")
      .get(key) as { receipt: string | null } | undefined;
    return existing?.receipt
      ? { kind: "completed", receipt: JSON.parse(existing.receipt) as ReviewReceipt }
      : { kind: "running" };
  }

  renew(key: string, owner: string, leaseMs: number): boolean {
    return this.db.prepare(`UPDATE vectora_bot_reviews SET lease_until=?
      WHERE review_key=? AND owner=? AND receipt IS NULL AND lease_until>?`)
      .run(this.now() + leaseMs, key, owner, this.now()).changes === 1;
  }

  complete(key: string, owner: string, receipt: ReviewReceipt): boolean {
    return this.db.prepare(`UPDATE vectora_bot_reviews SET receipt=?, owner=NULL, lease_until=0
      WHERE review_key=? AND owner=? AND receipt IS NULL AND lease_until>?`)
      .run(JSON.stringify(receipt), key, owner, this.now()).changes === 1;
  }

  release(key: string, owner: string): void {
    this.db.prepare(`UPDATE vectora_bot_reviews SET owner=NULL, lease_until=0
      WHERE review_key=? AND owner=? AND receipt IS NULL`).run(key, owner);
  }
}
