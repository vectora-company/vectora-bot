import { createServer } from "node:http";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { loadHostEngine } from "./engine-loader.js";
import { HostRuntime } from "./host-runtime.js";
import { MemoryChannel } from "./memory-channel.js";
import { SessionStore } from "./session-store.js";

it.runIf(process.env.VECTORA_TEST_ENGINE === "1")("recebe SSE OpenAI-compatible pelo provider nativo", async () => {
  let received: { model?: string; messages?: unknown[]; tools?: unknown[] } = {};
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      received = JSON.parse(Buffer.concat(chunks).toString()) as typeof received;
      res.writeHead(200, { "content-type": "text/event-stream" });
      const events = [
        { id: "chat-1", object: "chat.completion.chunk", model: "test", choices: [
          { index: 0, delta: { role: "assistant", content: "Olá" }, finish_reason: null }] },
        { id: "chat-1", object: "chat.completion.chunk", model: "test", choices: [
          { index: 0, delta: {}, finish_reason: "stop" }] },
      ];
      for (const event of events) res.write(`data: ${JSON.stringify(event)}\n\n`);
      res.end("data: [DONE]\n\n");
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Servidor de teste indisponível");
  const dir = mkdtempSync(join(tmpdir(), "bot-http-"));
  const store = new SessionStore(join(dir, "db.sqlite"));
  try {
    const { binding } = await loadHostEngine();
    const channel = new MemoryChannel();
    const runtime = new HostRuntime(binding, store, channel,
      { operator: "test", baseUrl: `http://127.0.0.1:${address.port}/v1`, model: "test" });
    await runtime.receive({ operator: "test", channel: "memory", user: "u", thread: "t", id: "1", text: "oi" });
    expect(received.model).toBe("test");
    expect(received.tools).toHaveLength(4);
    expect(channel.messages[0]?.text).toBe("Olá");
  } finally {
    store.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    rmSync(dir, { recursive: true, force: true });
  }
}, 30_000);
