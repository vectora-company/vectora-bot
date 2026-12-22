import { createHmac, timingSafeEqual } from "node:crypto";
import { createServer, type Server } from "node:http";
import { z } from "zod";
import { bearerMatches, handleReview, parseReviewInput, readReviewInput, type ReviewHost } from "./review.js";
import type { SqliteReviewQueue } from "./review-queue.js";

const MAX_WEBHOOK_BYTES = 1024 * 1024;
const eventSchema = z.object({
  action: z.string(),
  installation: z.object({ id: z.number().int().positive().max(Number.MAX_SAFE_INTEGER) }),
  repository: z.object({ full_name: z.string() }),
  pull_request: z.object({
    number: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
    head: z.object({ sha: z.string() }),
  }),
});

export function verifyGitHubSignature(body: Uint8Array, signature: string | null, secret: string): boolean {
  if (!secret || !signature || !/^sha256=[a-f0-9]{64}$/.test(signature)) return false;
  const expected = createHmac("sha256", secret).update(body).digest();
  return timingSafeEqual(expected, Buffer.from(signature.slice(7), "hex"));
}

/** Authenticate GitHub before translating an event into the shared review contract. */
export async function handleGitHubWebhook(request: Request, secret: string, host: ReviewHost,
  queue?: SqliteReviewQueue): Promise<Response> {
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
  if (request.headers.get("x-github-event") !== "pull_request") return new Response(null, { status: 204 });
  const deliveryId = request.headers.get("x-github-delivery");
  let event: z.infer<typeof eventSchema>;
  try {
    event = eventSchema.parse(JSON.parse(body.toString("utf8")));
  } catch {
    return new Response(null, { status: 400 });
  }
  if (!["opened", "synchronize", "reopened", "ready_for_review"].includes(event.action)) {
    return new Response(null, { status: 204 });
  }
  let input;
  try {
    input = parseReviewInput({ version: 1, installationId: event.installation.id,
      repository: event.repository.full_name, pullRequest: event.pull_request.number,
      headSha: event.pull_request.head.sha, deliveryId });
  } catch {
    return Response.json({ error: "invalid_request" }, { status: 400 });
  }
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

/** Standalone host entry point. Bind locally by default and terminate TLS at the host proxy. */
export function startWebhookServer(options: {
  host: ReviewHost; secret: string; port: number; hostname?: string; reviewToken?: string; queue?: SqliteReviewQueue;
}): Server {
  if (!options.secret) throw new Error("A GitHub webhook secret is required");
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
          else response = Response.json({ status: "queued", key: options.queue.enqueue(input) }, { status: 202 });
        }
      } else response = reviewRoute
        ? await handleReview(request, { authenticate: async (req) => bearerMatches(req.headers.get("authorization"), options.reviewToken ?? ""),
            resolveTarget: (input) => options.host.resolveTarget(input), runReview: (target, signal) => options.host.runReview(target, signal),
            publishOnce: (input, result, key) => options.host.publishOnce(input, result, key), store: options.host.store })
        : await handleGitHubWebhook(request, options.secret, options.host, options.queue);
      outgoing.writeHead(response.status, Object.fromEntries(response.headers));
      outgoing.end(Buffer.from(await response.arrayBuffer()));
    } catch {
      if (!outgoing.headersSent) outgoing.writeHead(503);
      outgoing.end();
    }
  });
  return server.listen(options.port, options.hostname ?? "127.0.0.1");
}
