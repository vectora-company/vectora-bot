import { createHmac } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SqliteReviewStore } from "./review-store.js";
import { SqliteReviewQueue } from "./review-queue.js";
import type { ReviewHost } from "./review.js";
import { handleGitHubWebhook, reviewInputFromGitHubEvent, startWebhookServer } from "./webhook.js";

const dbs: DatabaseSync[] = [];
afterEach(() => dbs.splice(0).forEach((db) => db.close()));
const sha = "a".repeat(40);
const payload = JSON.stringify({ action: "opened", installation: { id: 7 },
  repository: { full_name: "owner/repo" },
  pull_request: { number: 2, author_association: "OWNER", head: { sha } } });
function headers(body = payload) {
  return { "x-hub-signature-256": `sha256=${createHmac("sha256", "hook-secret").update(body).digest("hex")}`,
    "x-github-event": "pull_request", "x-github-delivery": "delivery-1" };
}
function host(): ReviewHost {
  const db = new DatabaseSync(":memory:");
  dbs.push(db);
  return {
    authenticate: async () => false,
    resolveTarget: vi.fn(async (input) => ({ repository: input.repository,
      pullRequest: input.pullRequest, headSha: input.headSha, title: "PR", diff: "+x" })),
    runReview: vi.fn(async () => ({ summary: "Reviewed" })),
    publishOnce: vi.fn(async () => ({ url: "https://github.com/owner/repo/pull/2" })),
    store: new SqliteReviewStore(db),
  };
}
describe("GitHub webhook", () => {
  it("exposes authenticated queued review status", async () => {
    const db = new DatabaseSync(":memory:");
    dbs.push(db);
    const h = { ...host(), store: new SqliteReviewStore(db) };
    const queue = new SqliteReviewQueue(db);
    const server = startWebhookServer({ host: h, queue, secret: "hook-secret", reviewToken: "review-secret", port: 0 });
    try {
      if (!server.listening) await new Promise<void>((resolve) => server.once("listening", resolve));
      const address = server.address();
      if (!address || typeof address === "string") throw new Error("Missing address");
      const base = `http://127.0.0.1:${address.port}/v1/reviews`;
      const headers = { authorization: "Bearer review-secret" };
      const response = await fetch(base, { method: "POST", headers, body: JSON.stringify({
        version: 1, installationId: 7, repository: "owner/repo", pullRequest: 2, headSha: sha, deliveryId: "run-1",
      }) });
      expect(response.status).toBe(202);
      const { key } = await response.json() as { key: string };
      expect((await fetch(`${base}/${key}`)).status).toBe(401);
      expect(await (await fetch(`${base}/${key}`, { headers })).json()).toEqual({ status: "pending" });
      expect((await fetch(`${base}/${"b".repeat(64)}`, { headers })).status).toBe(404);
      expect(h.runReview).not.toHaveBeenCalled();
    } finally {
      await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    }
  });
  it("acknowledges authenticated deliveries after durable enqueue without running inference", async () => {
    const h = host();
    const db = new DatabaseSync(":memory:");
    dbs.push(db);
    const queue = new SqliteReviewQueue(db);
    const request = () => new Request("http://localhost", { method: "POST", headers: headers(), body: payload });
    expect((await handleGitHubWebhook(request(), "wrong", h, queue)).status).toBe(401);
    expect((await handleGitHubWebhook(request(), "hook-secret", h, queue)).status).toBe(202);
    expect((await handleGitHubWebhook(request(), "hook-secret", h, queue)).status).toBe(202);
    expect(h.runReview).not.toHaveBeenCalled();
    expect(queue.claim()).not.toBeNull();
    expect(queue.claim()).toBeNull();
  });
  it("rejects invalid signatures and deduplicates valid deliveries", async () => {
    const h = host();
    const req = (body = payload) => new Request("http://localhost", { method: "POST", headers: headers(), body });
    expect((await handleGitHubWebhook(req(payload + " "), "hook-secret", h)).status).toBe(401);
    expect(h.resolveTarget).not.toHaveBeenCalled();
    expect((await handleGitHubWebhook(req(), "hook-secret", h)).status).toBe(200);
    expect((await handleGitHubWebhook(req(), "hook-secret", h)).status).toBe(200);
    expect(h.runReview).toHaveBeenCalledTimes(1);
  });
  it("serves the webhook over HTTP", async () => {
    const server = startWebhookServer({ host: host(), secret: "hook-secret", port: 0 });
    try {
      if (!server.listening) await new Promise<void>((resolve, reject) => {
        server.once("listening", resolve); server.once("error", reject);
      });
      const address = server.address();
      if (!address || typeof address === "string") throw new Error("Missing address");
      const health = await fetch(`http://127.0.0.1:${address.port}/healthz?probe=1`);
      expect(health.status).toBe(200);
      expect(await health.json()).toEqual({ status: "ok" });
      const response = await fetch(`http://127.0.0.1:${address.port}/webhooks/github?source=test`, {
        method: "POST", headers: headers(), body: payload,
      });
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ url: "https://github.com/owner/repo/pull/2" });
    } finally {
      await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    }
  });
  it("requires explicit opt-in and a dedicated bearer for the review API", async () => {
    const h = host();
    const server = startWebhookServer({ host: h, secret: "hook-secret", reviewToken: "review-secret", port: 0 });
    try {
      if (!server.listening) await new Promise<void>((resolve) => server.once("listening", resolve));
      const address = server.address();
      if (!address || typeof address === "string") throw new Error("Missing address");
      const body = JSON.stringify({ version: 1, installationId: 7, repository: "owner/repo",
        pullRequest: 2, headSha: sha, deliveryId: "run-1" });
      const send = (token: string) => fetch(`http://127.0.0.1:${address.port}/v1/reviews`, {
        method: "POST", body, headers: { authorization: `Bearer ${token}` },
      });
      expect((await send("hook-secret")).status).toBe(401);
      expect(h.resolveTarget).not.toHaveBeenCalled();
      expect((await send("review-secret")).status).toBe(200);
    } finally {
      await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    }
  });
});

describe("política de gasto do webhook", () => {
  const pr = (extra: Record<string, unknown>) => ({
    action: "opened", installation: { id: 7 }, repository: { full_name: "owner/repo" },
    pull_request: { number: 2, author_association: "OWNER", head: { sha }, ...extra },
  });
  it("não dispara review pago para autor externo, fork ou draft", () => {
    expect(reviewInputFromGitHubEvent("pull_request", pr({}), "d1")).not.toBeNull();
    expect(reviewInputFromGitHubEvent("pull_request",
      pr({ author_association: "NONE" }), "d1")).toBeNull();
    expect(reviewInputFromGitHubEvent("pull_request",
      pr({ author_association: "FIRST_TIME_CONTRIBUTOR" }), "d1")).toBeNull();
    expect(reviewInputFromGitHubEvent("pull_request",
      pr({ head: { sha, repo: { full_name: "mallory/repo", fork: true } } }), "d1")).toBeNull();
    expect(reviewInputFromGitHubEvent("pull_request",
      pr({ head: { sha, repo: { full_name: "mallory/repo", fork: true } } }), "d1",
      { allowForks: true })).not.toBeNull();
    expect(reviewInputFromGitHubEvent("pull_request", pr({ draft: true }), "d1")).toBeNull();
    expect(reviewInputFromGitHubEvent("pull_request",
      pr({ author_association: "NONE" }), "d1",
      { allowedAssociations: ["NONE"] })).not.toBeNull();
  });
  it("review_requested só para o bot configurado/derivado", () => {
    const event = { ...pr({}), action: "review_requested",
      requested_reviewer: { login: "other[bot]", type: "Bot" } };
    expect(reviewInputFromGitHubEvent("pull_request", event, "d1")).toBeNull();
    expect(reviewInputFromGitHubEvent("pull_request", event, "d1",
      { botLogin: "vectora-bot[bot]" })).toBeNull();
    const ours = { ...event, requested_reviewer: { login: "vectora-bot[bot]", type: "Bot" } };
    expect(reviewInputFromGitHubEvent("pull_request", ours, "d1",
      { botLogin: "vectora-bot[bot]" })).not.toBeNull();
  });
  it("respeita repo desabilitado e teto diário antes de enfileirar", async () => {
    const h = host();
    const db = new DatabaseSync(":memory:");
    dbs.push(db);
    const queue = new SqliteReviewQueue(db);
    const request = (delivery: string, prNumber: number) => {
      const body = JSON.stringify({ action: "opened", installation: { id: 7 },
        repository: { full_name: "owner/repo" },
        pull_request: { number: prNumber, author_association: "OWNER", head: { sha } } });
      return new Request("http://localhost", { method: "POST", body, headers: {
        "x-hub-signature-256": `sha256=${createHmac("sha256", "hook-secret").update(body).digest("hex")}`,
        "x-github-event": "pull_request", "x-github-delivery": delivery } });
    };
    expect((await handleGitHubWebhook(request("d1", 2), "hook-secret", h, queue,
      { isRepositoryEnabled: () => false })).status).toBe(200);
    expect(queue.claim()).toBeNull();
    expect((await handleGitHubWebhook(request("d1", 2), "hook-secret", h, queue,
      { maxReviewsPerDay: 1 })).status).toBe(202);
    // Mesmo job de novo não estoura o teto (idempotente).
    expect((await handleGitHubWebhook(request("d2", 2), "hook-secret", h, queue,
      { maxReviewsPerDay: 1 })).status).toBe(202);
    expect((await handleGitHubWebhook(request("d3", 3), "hook-secret", h, queue,
      { maxReviewsPerDay: 1 })).status).toBe(429);
  });
});
