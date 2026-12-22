import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { loadHostEngine } from "./engine-loader.js";
import { HostRuntime } from "./host-runtime.js";
import { MemoryChannel } from "./memory-channel.js";
import { SessionStore } from "./session-store.js";

// Opt in with a real OpenAI-compatible provider. No credentials are logged.
it.runIf(process.env.VECTORA_TEST_PROVIDER === "1")("chat real pelo binding da Engine", async () => {
  const baseUrl = process.env.VECTORA_ENGINE_BASE_URL;
  const model = process.env.VECTORA_ENGINE_MODEL;
  if (!baseUrl || !model) throw new Error("Configure endpoint e modelo para o teste real");
  const dir = mkdtempSync(join(tmpdir(), "bot-provider-"));
  const store = new SessionStore(join(dir, "test.sqlite"));
  try {
    const { binding } = await loadHostEngine();
    const channel = new MemoryChannel();
    const runtime = new HostRuntime(binding, store, channel, { operator: "test", baseUrl, model,
      ...(process.env.VECTORA_ENGINE_API_KEY ? { apiKey: process.env.VECTORA_ENGINE_API_KEY } : {}) });
    await runtime.receive({ operator: "test", channel: "memory", user: "test", thread: "integration",
      id: "hello", text: "Responda apenas com Olá. Não use ferramentas." });
    expect(channel.approvals).toHaveLength(0);
    expect(channel.messages[0]?.text.trim()).toBeTruthy();
  } finally { store.close(); rmSync(dir, { recursive: true, force: true }); }
}, 180_000);
