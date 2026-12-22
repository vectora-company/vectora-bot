import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SqliteReviewQueue, startReviewWorker } from "./review-queue.js";
import { SqliteReviewStore } from "./review-store.js";
import type { ReviewHost, ReviewInput } from "./review.js";

const databases: DatabaseSync[] = [];
afterEach(() => databases.splice(0).forEach((db) => db.close()));
const input: ReviewInput = { version: 1, installationId: 7, repository: "owner/repo",
  pullRequest: 2, headSha: "a".repeat(40), deliveryId: "delivery-1" };
function setup() {
  const db = new DatabaseSync(":memory:");
  databases.push(db);
  let now = 1000;
  const queue = new SqliteReviewQueue(db, () => now);
  return { db, queue, advance: (ms: number) => { now += ms; } };
}
describe("durable review queue", () => {
  it("deduplicates deliveries and recovers expired leases", () => {
    const { queue, advance } = setup();
    expect(queue.enqueue(input)).toBe(queue.enqueue({ ...input, deliveryId: "delivery-2" }));
    const first = queue.claim()!;
    expect(queue.claim()).toBeNull();
    advance(60_001);
    const next = queue.claim()!;
    expect(next.owner).not.toBe(first.owner);
    expect(next.attempts).toBe(2);
    expect(queue.renew(first.key, first.owner)).toBe(false);
    queue.finish(first.key, first.owner, "done");
    expect(queue.renew(next.key, next.owner)).toBe(true);
    queue.finish(next.key, next.owner, "done");
    expect(queue.claim()).toBeNull();
  });
  it("re-enqueue revive failed e claim respeita o teto de tentativas", () => {
    const { db, queue, advance } = setup();
    const key = queue.enqueue(input);
    const job = queue.claim()!;
    queue.finish(job.key, job.owner, "failed", 0, "terminal");
    expect(queue.status(key)).toEqual({ status: "failed" });
    expect(queue.enqueue({ ...input, deliveryId: "delivery-2" })).toBe(key);
    expect(queue.status(key)).toEqual({ status: "pending" });
    // Estoura as tentativas: claim não reivindica além do teto.
    db.prepare("UPDATE vectora_bot_review_jobs SET attempts=8,state='pending',available_at=0").run();
    expect(queue.claim()).toBeNull();
    expect(queue.status(key)).toEqual({ status: "failed" });
    advance(1000);
    expect(queue.claim()).toBeNull();
  });
  it("retries transient failures and completes after recovery", async () => {
    const { db, queue, advance } = setup();
    queue.enqueue(input);
    const runReview = vi.fn().mockRejectedValueOnce(new Error("private")).mockResolvedValue({ summary: "OK" });
    const host: ReviewHost = { authenticate: async () => true,
      resolveTarget: async () => ({ repository: input.repository, pullRequest: 2, headSha: input.headSha,
        title: "PR", diff: "+x" }), runReview,
      publishOnce: async () => ({ url: "https://github.com/owner/repo/pull/2" }),
      store: new SqliteReviewStore(db, () => 1000) };
    let stop = startReviewWorker(queue, host);
    await vi.waitFor(() => expect(db.prepare("SELECT state FROM vectora_bot_review_jobs").get()).toEqual({ state: "pending" }));
    await stop();
    advance(10_000);
    stop = startReviewWorker(queue, host);
    await vi.waitFor(() => expect(db.prepare("SELECT state FROM vectora_bot_review_jobs").get()).toEqual({ state: "done" }));
    await stop();
    expect(runReview).toHaveBeenCalledTimes(2);
  });
});
