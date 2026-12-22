// GitHub review boundary. The host owns GitHub credentials and Engine execution.
import { createHash, timingSafeEqual } from "node:crypto";
import { z } from "zod";

const inputSchema = z.object({
  version: z.literal(1),
  installationId: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  repository: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9-]{0,38}\/[a-zA-Z0-9_.-]{1,100}$/)
    .refine((value) => ![".", ".."].includes(value.split("/")[1] ?? "")),
  pullRequest: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  headSha: z.string().regex(/^[a-f0-9]{40}$/),
  deliveryId: z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/),
  trigger: z.enum(["pull_request", "review_requested", "checks_failed", "mention", "action"]).default("pull_request"),
  idempotencyScope: z.string().regex(/^[a-zA-Z0-9_.:@/\[\]-]{1,160}$/).optional(),
}).strict();

export function parseReviewInput(value: unknown): ReviewInput {
  return inputSchema.parse(value);
}

export type ReviewInput = Omit<z.infer<typeof inputSchema>, "trigger"> & { trigger?: z.infer<typeof inputSchema>["trigger"] };
export interface ReviewFileContext {
  path: string;
  status: string;
  additions: number;
  deletions: number;
  patch?: string;
  content?: string;
}
export interface ReviewCheckContext {
  name: string;
  status: string;
  conclusion: string | null;
  detailsUrl?: string;
}
export type ReviewTarget = {
  repository: string;
  pullRequest: number;
  headSha: string;
  // The host supplies trusted GitHub metadata and keeps credentials private.
  title: string;
  body?: string;
  baseRef?: string;
  headRef?: string;
  author?: string;
  diff: string;
  files?: ReviewFileContext[];
  checks?: ReviewCheckContext[];
  relatedTests?: string[];
  trigger?: ReviewInput["trigger"];
  language?: string;
  rules?: string;
  authorAssociation?: string;
  fromFork?: boolean;
  draft?: boolean;
  state?: string;
};

/** Erro terminal: retry não muda o resultado (repo desabilitado, PR fechado, diff grande demais). */
export class TerminalReviewError extends Error {}

/**
 * Rebaixamento determinístico: approve com finding high/critical vira
 * request_changes, independente do que o modelo declarou.
 */
export function normalizeReviewResult(result: ReviewResult): ReviewResult {
  const severe = (result.findings ?? []).some(
    (finding) => finding.severity === "critical" || finding.severity === "high");
  if (severe && result.verdict === "approve")
    return { ...result, verdict: "request_changes" };
  return result;
}
export interface ReviewFinding {
  path: string;
  line: number;
  side?: "LEFT" | "RIGHT";
  severity: "critical" | "high" | "medium" | "low";
  title: string;
  body: string;
}
export type ReviewResult = {
  summary: string;
  verdict?: "approve" | "request_changes" | "comment";
  findings?: ReviewFinding[];
  usage?: { inputTokens: number; outputTokens: number; totalTokens: number };
};
export type ReviewReceipt = { url: string };
export type ReviewClaim =
  | { kind: "acquired"; owner: string }
  | { kind: "running" }
  | { kind: "completed"; receipt: ReviewReceipt };

export interface ReviewStore {
  claim(key: string, deliveryId: string, leaseMs: number): ReviewClaim;
  renew(key: string, owner: string, leaseMs: number): boolean;
  complete(key: string, owner: string, receipt: ReviewReceipt): boolean;
  release(key: string, owner: string): void;
}

export interface ReviewHost {
  /** Verify the caller for the selected hosted or self-hosted installation. */
  authenticate(request: Request): Promise<boolean>;
  /** Enforce installation/repository access and fetch current GitHub data. */
  resolveTarget(input: ReviewInput): Promise<ReviewTarget | null>;
  /** Invoke the Engine through the host's adapter. Never send GitHub tokens to it. */
  runReview(target: ReviewTarget, signal: AbortSignal): Promise<ReviewResult>;
  /** Upsert by key on GitHub, including after a crash between publish and commit. */
  publishOnce(input: ReviewInput, result: ReviewResult, key: string): Promise<ReviewReceipt>;
  store: ReviewStore;
}

export function bearerMatches(header: string | null, expected: string): boolean {
  if (!expected || !header?.startsWith("Bearer ")) return false;
  const actual = createHash("sha256").update(header.slice(7)).digest();
  const wanted = createHash("sha256").update(expected).digest();
  return timingSafeEqual(actual, wanted);
}

export function reviewKey(input: ReviewInput): string {
  return createHash("sha256").update(JSON.stringify([
    input.installationId, input.repository.toLowerCase(), input.pullRequest, input.headSha,
    input.idempotencyScope ?? "",
  ])).digest("hex");
}

async function readJson(request: Request): Promise<unknown> {
  const reader = request.body?.getReader();
  if (!reader) throw new Error("missing body");
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      length += part.value.byteLength;
      if (length > 32 * 1024) {
        await reader.cancel();
        throw new Error("body too large");
      }
      chunks.push(part.value);
    }
  } finally {
    reader.releaseLock();
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
}

export async function readReviewInput(request: Request): Promise<ReviewInput> {
  return parseReviewInput(await readJson(request));
}

const LEASE_MS = 60_000;

/** Shared HTTP boundary for webhook, Action and hosted adapters. */
export async function handleReview(request: Request, host: ReviewHost): Promise<Response> {
  if (request.method !== "POST") return new Response(null, { status: 405 });
  try {
    if (!(await host.authenticate(request))) return new Response(null, { status: 401 });
  } catch {
    return Response.json({ error: "authentication_unavailable" }, { status: 503 });
  }
  let input: ReviewInput;
  try {
    input = await readReviewInput(request);
  } catch {
    return Response.json({ error: "invalid_request" }, { status: 400 });
  }
  let target: ReviewTarget | null;
  try {
    target = await host.resolveTarget(input);
  } catch {
    return Response.json({ error: "github_unavailable" }, { status: 502 });
  }
  if (!target || target.repository.toLowerCase() !== input.repository.toLowerCase()
      || target.pullRequest !== input.pullRequest) {
    return Response.json({ error: "forbidden" }, { status: 403 });
  }
  if (input.headSha === "0".repeat(40)) input = { ...input, headSha: target.headSha };
  if (target.headSha !== input.headSha) {
    return Response.json({ error: "stale_head" }, { status: 409 });
  }
  const key = reviewKey(input);
  let claim: ReviewClaim;
  try {
    claim = host.store.claim(key, input.deliveryId, LEASE_MS);
  } catch {
    return Response.json({ error: "storage_unavailable" }, { status: 503 });
  }
  if (claim.kind === "completed") return Response.json(claim.receipt);
  if (claim.kind === "running") return Response.json({ status: "running" }, { status: 202 });

  const controller = new AbortController();
  const cancel = () => controller.abort();
  request.signal.addEventListener("abort", cancel, { once: true });
  if (request.signal.aborted) cancel();
  const heartbeat = setInterval(() => {
    try {
      if (!host.store.renew(key, claim.owner, LEASE_MS)) controller.abort();
    } catch {
      controller.abort();
    }
  }, LEASE_MS / 3);
  heartbeat.unref();
  try {
    const result = normalizeReviewResult(await host.runReview(target, controller.signal));
    if (controller.signal.aborted || !host.store.renew(key, claim.owner, LEASE_MS)) {
      return Response.json({ error: "lease_lost" }, { status: 409 });
    }
    const receipt = await host.publishOnce(input, result, key);
    if (!host.store.complete(key, claim.owner, receipt)) {
      return Response.json({ error: "lease_lost" }, { status: 409 });
    }
    return Response.json(receipt);
  } catch (error) {
    if (error instanceof TerminalReviewError)
      return Response.json({ error: "terminal" }, { status: 403 });
    // Errors may contain provider credentials or source code. Never return them.
    return Response.json({ error: "review_failed" }, { status: 502 });
  } finally {
    clearInterval(heartbeat);
    request.signal.removeEventListener("abort", cancel);
    try {
      host.store.release(key, claim.owner);
    } catch {
      // An unavailable store leaves the lease to expire.
    }
  }
}
