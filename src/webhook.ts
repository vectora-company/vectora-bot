import { createHmac, timingSafeEqual } from "node:crypto";
import { createServer, type Server } from "node:http";
import { z } from "zod";
import { bearerMatches, handleReview, parseReviewInput, readReviewInput, type ReviewHost, type ReviewInput } from "./review.js";
import { LATEST_HEAD_SHA } from "./github.js";
import { assertStrongToken } from "./operator-config.js";
import type { SqliteReviewQueue } from "./review-queue.js";

const MAX_WEBHOOK_BYTES = 1024 * 1024;
const positiveId = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const pullRequestSchema = z.object({
  number: positiveId,
  draft: z.boolean().optional(),
  state: z.string().optional(),
  author_association: z.string().optional(),
  head: z.object({
    sha: z.string(),
    repo: z.object({ full_name: z.string().optional(), fork: z.boolean().optional() })
      .nullable().optional(),
  }),
  user: z.object({ login: z.string(), type: z.string().optional() }).nullable().optional(),
});
const eventSchema = z.object({
  action: z.string(),
  installation: z.object({ id: positiveId }),
  repository: z.object({ full_name: z.string() }),
  pull_request: pullRequestSchema.optional(),
  requested_reviewer: z.object({ login: z.string(), type: z.string().optional() }).nullable().optional(),
  issue: z.object({
    number: positiveId,
    pull_request: z.object({ url: z.string() }).optional(),
  }).optional(),
  comment: z.object({
    id: positiveId,
    body: z.string().max(100_000),
    author_association: z.string().optional(),
    pull_request_url: z.string().max(2048).optional(),
    user: z.object({ login: z.string(), type: z.string().optional() }).nullable().optional(),
  }).optional(),
  check_run: z.object({
    id: positiveId,
    name: z.string().max(500),
    status: z.string(),
    conclusion: z.string().nullable(),
    head_sha: z.string(),
    app: z.object({ slug: z.string().optional(), name: z.string().optional() }).nullable().optional(),
    pull_requests: z.array(z.object({
      number: positiveId,
      head: z.object({ sha: z.string() }),
    })).max(20).default([]),
  }).optional(),
});

export interface GitHubWebhookOptions {
  botLogin?: string;
  /** author_association aceitas para disparar review pago. */
  allowedAssociations?: readonly string[];
  /** Permitir PR vindo de fork (padrão: não). */
  allowForks?: boolean;
  /** Teto de reviews enfileirados por repo/instalação em 24h; 0 = sem teto. */
  maxReviewsPerDay?: number;
  /** Repositório habilitado na configuração do operador. */
  isRepositoryEnabled?: (repository: string) => boolean;
  now?: () => number;
}

export const DEFAULT_ALLOWED_ASSOCIATIONS = ["OWNER", "MEMBER", "COLLABORATOR"] as const;

export function associationAllowed(
  association: string | undefined, options: GitHubWebhookOptions = {},
): boolean {
  const allowed = options.allowedAssociations ?? DEFAULT_ALLOWED_ASSOCIATIONS;
  return allowed.includes((association ?? "").toUpperCase());
}

function normalizedLogin(login: string): string {
  return login.trim().toLowerCase().replace(/\[bot\]$/, "");
}

function isBotReviewer(login: string, _type: string | undefined, configured?: string): boolean {
  // Só o login do bot configurado/derivado do GitHub App; qualquer outro
  // bot revisor não dispara review pago nesta instância.
  if (!configured) return false;
  return normalizedLogin(login) === normalizedLogin(configured);
}

function mentionsBot(body: string, configured?: string): boolean {
  const names = configured ? [normalizedLogin(configured)] : ["vectora-bot", "vectora"];
  const lower = body.toLowerCase();
  return names.some((name) => new RegExp(`(^|\\s)@${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(\\b|\\[bot\\])`).test(lower)) ||
    /(^|\s)\/vectora(?:-bot)?\s+review\b/i.test(body);
}

/** Translate an authenticated GitHub delivery into a durable review job. */
export function reviewInputFromGitHubEvent(
  eventName: string | null,
  raw: unknown,
  deliveryId: string | null,
  options: GitHubWebhookOptions = {},
): ReviewInput | null {
  const event = eventSchema.parse(raw);
  const base = {
    version: 1 as const,
    installationId: event.installation.id,
    repository: event.repository.full_name,
    deliveryId: deliveryId ?? "",
  };
  if (eventName === "pull_request" && event.pull_request) {
    // Draft e PR fechado não gastam modelo.
    if (event.pull_request.draft) return null;
    if (event.pull_request.state && event.pull_request.state !== "open") return null;
    if (["opened", "synchronize", "reopened", "ready_for_review"].includes(event.action)) {
      if (!associationAllowed(event.pull_request.author_association, options)) return null;
      const headRepo = event.pull_request.head.repo;
      const fromFork = Boolean(headRepo?.fork) || Boolean(headRepo?.full_name &&
        headRepo.full_name.toLowerCase() !== event.repository.full_name.toLowerCase());
      if (fromFork && !options.allowForks) return null;
      if (event.pull_request.user?.type === "Bot") return null;
      return parseReviewInput({ ...base, pullRequest: event.pull_request.number,
        headSha: event.pull_request.head.sha, trigger: "pull_request" });
    }
    if (event.action === "review_requested" && event.requested_reviewer &&
        isBotReviewer(event.requested_reviewer.login, event.requested_reviewer.type, options.botLogin)) {
      return parseReviewInput({ ...base, pullRequest: event.pull_request.number,
        headSha: event.pull_request.head.sha, trigger: "review_requested",
        idempotencyScope: `review-requested:${event.requested_reviewer.login.toLowerCase()}` });
    }
    return null;
  }
  if ((eventName === "issue_comment" || eventName === "pull_request_review_comment") &&
      event.action === "created" && event.comment) {
    // issue_comment traz issue.pull_request; pull_request_review_comment
    // traz comment.pull_request_url (…/pulls/{n}) e pull_request no topo.
    const pullNumber = event.issue?.pull_request ? event.issue.number
      : event.pull_request?.number ??
        Number(/\/pulls\/(\d+)$/.exec(event.comment.pull_request_url ?? "")?.[1] ?? NaN);
    if (!Number.isSafeInteger(pullNumber) || pullNumber < 1) return null;
    if (event.pull_request?.draft) return null;
    if (!associationAllowed(event.comment.author_association, options)) return null;
    if (event.comment.user?.type === "Bot") return null;
    if (!mentionsBot(event.comment.body, options.botLogin)) return null;
    return parseReviewInput({ ...base, pullRequest: pullNumber,
      headSha: LATEST_HEAD_SHA, trigger: "mention",
      idempotencyScope: `mention:${event.comment.id}` });
  }
  if (eventName === "check_run" && event.action === "completed" && event.check_run &&
      ["failure", "timed_out", "action_required"].includes(event.check_run.conclusion ?? "")) {
    const app = `${event.check_run.app?.slug ?? ""} ${event.check_run.app?.name ?? ""}`.toLowerCase();
    if (app.includes("vectora")) return null;
    const pull = event.check_run.pull_requests[0];
    if (!pull) return null;
    return parseReviewInput({ ...base, pullRequest: pull.number,
      headSha: pull.head.sha || event.check_run.head_sha, trigger: "checks_failed",
      idempotencyScope: `check:${event.check_run.id}` });
  }
  return null;
}

export function verifyGitHubSignature(body: Uint8Array, signature: string | null, secret: string): boolean {
  if (!secret || !signature || !/^sha256=[a-f0-9]{64}$/.test(signature)) return false;
  const expected = createHmac("sha256", secret).update(body).digest();
  return timingSafeEqual(expected, Buffer.from(signature.slice(7), "hex"));
}

/** Authenticate GitHub before translating an event into the shared review contract. */
export async function handleGitHubWebhook(request: Request, secret: string, host: ReviewHost,
  queue?: SqliteReviewQueue, options: GitHubWebhookOptions = {}): Promise<Response> {
  if (request.method !== "POST") return new Response(null, { status: 405 });
  const reader = request.body?.getReader();
  if (!reader) return new Response(null, { status: 400 });
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      length += part.value.byteLength;
      if (length > MAX_WEBHOOK_BYTES) {
        await reader.cancel();
        return new Response(null, { status: 413 });
      }
      chunks.push(part.value);
    }
  } catch {
    return new Response(null, { status: 400 });
  } finally {
    reader.releaseLock();
  }
  const body = Buffer.concat(chunks);
  if (!verifyGitHubSignature(body, request.headers.get("x-hub-signature-256"), secret)) {
    return new Response(null, { status: 401 });
  }
  let input: ReviewInput | null;
  try {
    input = reviewInputFromGitHubEvent(
      request.headers.get("x-github-event"),
      JSON.parse(body.toString("utf8")),
      request.headers.get("x-github-delivery"),
      options,
    );
  } catch {
    return Response.json({ error: "invalid_request" }, { status: 400 });
  }
  if (!input) return new Response(null, { status: 204 });
  if (queue && input.headSha === LATEST_HEAD_SHA) {
    // Resolve o head SHA antes de enfileirar: a chave devolvida é a mesma
    // do review publicado, e o recibo da menção é encontrável pelo status.
    let target;
    try { target = await host.resolveTarget(input); } catch {
      return Response.json({ error: "github_unavailable" }, { status: 502 });
    }
    if (!target) return Response.json({ status: "ignored", reason: "target_unavailable" }, { status: 200 });
    input = { ...input, headSha: target.headSha };
  }
  const gate = enqueueGate(input, queue, options);
  if (gate) return gate;
  if (queue) {
    try {
      return Response.json({ status: "queued", key: queue.enqueue(input) }, { status: 202 });
    } catch {
      return Response.json({ error: "storage_unavailable" }, { status: 503 });
    }
  }
  const internal = new Request("http://localhost/review", {
    method: "POST",
    signal: request.signal,
    body: JSON.stringify(input),
  });
  // The external request has already passed GitHub's HMAC verification.
  return handleReview(internal, {
    authenticate: async () => true,
    resolveTarget: (input) => host.resolveTarget(input),
    runReview: (target, signal) => host.runReview(target, signal),
    publishOnce: (input, result, key) => host.publishOnce(input, result, key),
    store: host.store,
  });
}

/**
 * Portão de gasto antes de enfileirar: repositório desabilitado na config
 * e teto diário por repo/instalação. Retorna a resposta de recusa ou null.
 */
export function enqueueGate(
  input: ReviewInput, queue: SqliteReviewQueue | undefined, options: GitHubWebhookOptions,
): Response | null {
  if (options.isRepositoryEnabled && !options.isRepositoryEnabled(input.repository))
    return Response.json({ status: "ignored", reason: "repository_disabled" }, { status: 200 });
  const cap = options.maxReviewsPerDay ?? 0;
  if (queue && cap > 0 && !queue.exists(input)) {
    const now = (options.now ?? Date.now)();
    if (queue.countRecent(input.repository, input.installationId, now - 86_400_000) >= cap)
      return Response.json({ error: "daily_review_limit" }, { status: 429 });
  }
  return null;
}

/** Standalone host entry point. Bind locally by default and terminate TLS at the host proxy. */
export function startWebhookServer(options: {
  host: ReviewHost; secret: string; port: number; hostname?: string; reviewToken?: string; queue?: SqliteReviewQueue;
  botLogin?: string;
} & GitHubWebhookOptions): Server {
  if (!options.secret) throw new Error("A GitHub webhook secret is required");
  assertStrongToken("VECTORA_GITHUB_WEBHOOK_SECRET", options.secret);
  assertStrongToken("VECTORA_REVIEW_TOKEN", options.reviewToken);
  const server = createServer(async (incoming, outgoing) => {
    const pathname = new URL(incoming.url ?? "/", "http://localhost").pathname;
    if (pathname === "/healthz") {
      if (incoming.method !== "GET") { outgoing.writeHead(405).end(); return; }
      outgoing.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" })
        .end(JSON.stringify({ status: "ok" }));
      return;
    }
    const reviewRoute = pathname === "/v1/reviews" && Boolean(options.reviewToken);
    const statusKey = options.queue && options.reviewToken
      ? /^\/v1\/reviews\/([a-f0-9]{64})$/.exec(pathname)?.[1] : undefined;
    if (statusKey) {
      if (incoming.method !== "GET") { outgoing.writeHead(405).end(); return; }
      if (!bearerMatches(incoming.headers.authorization ?? null, options.reviewToken ?? "")) {
        outgoing.writeHead(401).end(); return;
      }
      try {
        const status = options.queue?.status(statusKey);
        outgoing.writeHead(status ? 200 : 404, { "Content-Type": "application/json", "Cache-Control": "no-store" })
          .end(JSON.stringify(status ?? { error: "not_found" }));
      } catch { outgoing.writeHead(503).end(); }
      return;
    }
    if (pathname !== "/webhooks/github" && !reviewRoute) {
      outgoing.writeHead(404).end();
      return;
    }
    if (incoming.method !== "POST") {
      outgoing.writeHead(405).end();
      return;
    }
    const chunks: Buffer[] = [];
    let size = 0;
    const controller = new AbortController();
    outgoing.on("close", () => { if (!outgoing.writableEnded) controller.abort(); });
    try {
      for await (const chunk of incoming) {
        const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as string);
        size += bytes.length;
        if (size > (reviewRoute ? 32 * 1024 : MAX_WEBHOOK_BYTES)) {
          outgoing.writeHead(413).end();
          return;
        }
        chunks.push(bytes);
      }
      const headers = new Headers();
      for (const name of ["x-hub-signature-256", "x-github-event", "x-github-delivery", "authorization"]) {
        const value = incoming.headers[name];
        if (typeof value === "string") headers.set(name, value);
      }
      const request = new Request(`http://localhost${reviewRoute ? "/v1/reviews" : "/webhooks/github"}`, {
        method: "POST", headers, body: Buffer.concat(chunks), signal: controller.signal,
      });
      let response: Response;
      if (reviewRoute && options.queue) {
        if (!bearerMatches(request.headers.get("authorization"), options.reviewToken ?? "")) {
          response = new Response(null, { status: 401 });
        } else {
          let input;
          try { input = await readReviewInput(request); } catch { /* Invalid request below. */ }
          if (!input) response = Response.json({ error: "invalid_request" }, { status: 400 });
          else {
            if (input.headSha === LATEST_HEAD_SHA) {
              const target = await options.host.resolveTarget(input).catch(() => null);
              if (!target) input = undefined;
              else input = { ...input, headSha: target.headSha };
            }
            response = !input
              ? Response.json({ status: "ignored", reason: "target_unavailable" }, { status: 200 })
              : enqueueGate(input, options.queue, options) ??
                Response.json({ status: "queued", key: options.queue.enqueue(input) }, { status: 202 });
          }
        }
      } else response = reviewRoute
        ? await handleReview(request, { authenticate: async (req) => bearerMatches(req.headers.get("authorization"), options.reviewToken ?? ""),
            resolveTarget: (input) => options.host.resolveTarget(input), runReview: (target, signal) => options.host.runReview(target, signal),
            publishOnce: (input, result, key) => options.host.publishOnce(input, result, key), store: options.host.store })
        : await handleGitHubWebhook(request, options.secret, options.host, options.queue, options);
      outgoing.writeHead(response.status, Object.fromEntries(response.headers));
      outgoing.end(Buffer.from(await response.arrayBuffer()));
    } catch {
      if (!outgoing.headersSent) outgoing.writeHead(503);
      outgoing.end();
    }
  });
  return server.listen(options.port, options.hostname ?? "127.0.0.1");
}
