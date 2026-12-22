import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GitHubReviews } from "./github.js";
import { bearerMatches, handleReview, normalizeReviewResult, reviewKey, type ReviewHost, type ReviewInput } from "./review.js";
import { SqliteReviewStore } from "./review-store.js";

const input: ReviewInput = {
  version: 1,
  installationId: 123,
  repository: "owner/repo",
  pullRequest: 42,
  headSha: "a".repeat(40),
  deliveryId: "delivery-1",
};
const databases: DatabaseSync[] = [];
function store(now?: () => number) {
  const db = new DatabaseSync(":memory:");
  databases.push(db);
  return new SqliteReviewStore(db, now);
}
afterEach(() => databases.splice(0).forEach((db) => db.close()));
function request(body: unknown = input, token = "secret") {
  return new Request("http://localhost/api/v1/reviews", {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}
function host(): ReviewHost {
  return {
    authenticate: async (req) => bearerMatches(req.headers.get("authorization"), "secret"),
    resolveTarget: vi.fn(async () => ({
      repository: input.repository, pullRequest: input.pullRequest,
      headSha: input.headSha, title: "Change", diff: "+change",
    })),
    runReview: vi.fn(async () => ({ summary: "Review" })),
    publishOnce: vi.fn(async () => ({ url: "https://github.com/owner/repo/pull/42#comment" })),
    store: store(),
  };
}

describe("review boundary", () => {
  it("authenticates and validates before accessing GitHub", async () => {
    const h = host();
    expect((await handleReview(request(input, "wrong"), h)).status).toBe(401);
    expect((await handleReview(request({ ...input, repository: "../repo" }), h)).status).toBe(400);
    expect((await handleReview(request({ ...input, unexpected: true }), h)).status).toBe(400);
    expect(h.resolveTarget).not.toHaveBeenCalled();
  });

  it("rejects unauthorized and stale targets", async () => {
    const h = host();
    h.resolveTarget = async () => null;
    expect((await handleReview(request(), h)).status).toBe(403);
    h.resolveTarget = async () => ({
      repository: input.repository, pullRequest: input.pullRequest,
      headSha: "b".repeat(40), title: "", diff: "",
    });
    expect((await handleReview(request(), h)).status).toBe(409);
    expect(h.runReview).not.toHaveBeenCalled();
  });

  it("deduplicates deliveries for the same revision and retries failures", async () => {
    const h = host();
    const original = h.runReview;
    h.runReview = vi.fn().mockRejectedValueOnce(new Error("secret")).mockImplementation(original);
    const failure = await handleReview(request(), h);
    expect(failure.status).toBe(502);
    expect(await failure.text()).not.toContain("secret");
    expect((await handleReview(request(), h)).status).toBe(200);
    expect((await handleReview(request({ ...input, deliveryId: "delivery-2" }), h)).status).toBe(200);
    expect(h.runReview).toHaveBeenCalledTimes(2);
    expect(h.publishOnce).toHaveBeenCalledTimes(1);
  });

  it("rebaixa approve com finding high/critical deterministicamente", async () => {
    expect(normalizeReviewResult({ summary: "x", verdict: "approve",
      findings: [{ path: "a.ts", line: 1, severity: "high", title: "t", body: "b" }] }).verdict)
      .toBe("request_changes");
    expect(normalizeReviewResult({ summary: "x", verdict: "approve",
      findings: [{ path: "a.ts", line: 1, severity: "low", title: "t", body: "b" }] }).verdict)
      .toBe("approve");
    const h = host();
    h.runReview = async () => ({ summary: "ok", verdict: "approve" as const,
      findings: [{ path: "a.ts", line: 1, severity: "critical" as const, title: "t", body: "b" }] });
    let published: unknown;
    h.publishOnce = async (_input, result) => { published = result; return { url: "https://x" }; };
    expect((await handleReview(request(), h)).status).toBe(200);
    expect((published as { verdict: string }).verdict).toBe("request_changes");
  });
  it("returns running for a concurrent request", async () => {
    const h = host();
    let finish!: () => void;
    const waiting = new Promise<void>((resolve) => { finish = resolve; });
    h.runReview = async () => { await waiting; return { summary: "done" }; };
    const first = handleReview(request(), h);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect((await handleReview(request(), h)).status).toBe(202);
    finish();
    expect((await first).status).toBe(200);
  });

  it("fences expired owners and separates installations and revisions", () => {
    let time = 100;
    const s = store(() => time);
    const key = reviewKey(input);
    const a = s.claim(key, input.deliveryId, 10);
    if (a.kind !== "acquired") throw new Error("expected claim");
    time = 111;
    const b = s.claim(key, "next", 10);
    if (b.kind !== "acquired") throw new Error("expected new claim");
    expect(s.renew(key, a.owner, 10)).toBe(false);
    expect(s.complete(key, a.owner, { url: "bad" })).toBe(false);
    s.release(key, a.owner);
    expect(s.complete(key, b.owner, { url: "good" })).toBe(true);
    expect(reviewKey({ ...input, installationId: 456 })).not.toBe(key);
    expect(reviewKey({ ...input, headSha: "b".repeat(40) })).not.toBe(key);
  });
});

describe("GitHub installation adapter", () => {
  it("fetches authoritative data and publishes only one formal marked review", async () => {
    const key = reviewKey(input);
    const calls: Array<{ path: string; init?: RequestInit }> = [];
    let published = false;
    const github = new GitHubReviews(async (installation, repo) => {
      expect(installation).toBe(input.installationId);
      expect(repo).toBe(input.repository);
      return {
        botUserId: 7,
        request: async (path, init) => {
          calls.push({ path, init });
          if (path.includes("/files?")) return Response.json([]);
          if (path.includes("/check-runs")) return Response.json({ check_runs: [] });
          if (path.includes("/reviews?")) return Response.json(published ? [{
            id: 1, body: `<!-- vectora-bot:${key} -->`,
            html_url: "https://github.com/owner/repo/pull/42#review-1",
            user: { id: 7 }, commit_id: input.headSha,
          }] : []);
          if (init?.method === "POST" && path.endsWith("/reviews")) {
            published = true;
            return Response.json({ html_url: "https://github.com/owner/repo/pull/42#review-1" });
          }
          if (init?.headers && new Headers(init.headers).get("accept")?.includes("diff")) return new Response("+diff");
          return Response.json({ number: 42, title: "PR", head: { sha: input.headSha } });
        },
      };
    });
    expect((await github.target(input))?.diff).toBe("+diff");
    expect(await github.publish(input, { summary: "Result" }, key))
      .toEqual({ url: "https://github.com/owner/repo/pull/42#review-1" });
    expect(await github.publish(input, { summary: "Result" }, key))
      .toEqual({ url: "https://github.com/owner/repo/pull/42#review-1" });
    expect(calls.filter((call) => call.init?.method === "POST")).toHaveLength(1);
  });

  it("marcador de reconciliação nunca é truncado", async () => {
    const key = reviewKey(input);
    let body = "";
    const github = new GitHubReviews(async () => ({
      botUserId: 7,
      request: async (path, init) => {
        if (path.includes("/reviews?")) return Response.json([]);
        if (init?.method === "POST") {
          body = JSON.parse(String(init.body)).body;
          return Response.json({ html_url: "https://github.com/owner/repo/pull/42#review-1" });
        }
        if (init?.headers && new Headers(init.headers).get("accept")?.includes("diff"))
          return new Response("+diff");
        return Response.json({ number: 42, title: "PR", state: "open", head: { sha: input.headSha } });
      },
    }));
    await github.publish(input, { summary: "x".repeat(60_000),
      findings: [{ path: "a.ts", line: 1, severity: "low", title: "t", body: "y".repeat(7_900) }] }, key);
    expect(body.length).toBeLessThanOrEqual(65_000);
    expect(body.endsWith(`<!-- vectora-bot:${key} -->`)).toBe(true);
  });
  it("não revisa PR fechado/merged", async () => {
    const github = new GitHubReviews(async () => ({
      botUserId: 7,
      request: async () => Response.json({ number: 42, title: "PR", state: "closed",
        merged: true, head: { sha: input.headSha } }),
    }));
    expect(await github.target(input)).toBeNull();
  });
  it("refuses a revoked installation", async () => {
    const github = new GitHubReviews(async () => null);
    expect(await github.target(input)).toBeNull();
    await expect(github.publish(input, { summary: "x" }, reviewKey(input))).rejects.toThrow("access revoked");
  });
});
