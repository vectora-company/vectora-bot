import type { ChatEvent } from "@vectora/engine";
import { Effect } from "effect";
import { describe, expect, it, vi } from "vitest";

import type { AcpHistoryPersistence } from "../acp-client";
import type { ProviderHistoryFragment } from "../provider-history";
import { EngineAgentClient } from "./engine-agent-client";

const identity = (value: unknown) => value;
const request = (client: EngineAgentClient, method: string, params: unknown) =>
  Effect.runPromise(client.request(method, params, identity));

function finished(client: EngineAgentClient): Promise<string> {
  return new Promise((resolve) => {
    const listener = (event: { method: string; params: unknown }) => {
      if (event.method !== "turn/completed") return;
      client.off("notification", listener);
      resolve((event.params as { turn: { status: string } }).turn.status);
    };
    client.on("notification", listener);
  });
}

describe("EngineAgentClient", () => {
  it("rejects skills with missing dependencies before starting a thread", async () => {
    const client = new EngineAgentClient({ baseUrl: "http://localhost/v1", models: ["local"], skills: {
      review: { version: "1.0.0", dependencies: { missing: "^1.0.0" }, instructions: "Review" },
    } });
    client.start();
    await expect(request(client, "thread/start", { model: "local" })).rejects.toThrow();
    await Effect.runPromise(client.stop());
  });

  it("orders trusted skills by dependency on start and resume", async () => {
    const sent: unknown[] = [];
    const client = new EngineAgentClient({ baseUrl: "http://localhost/v1", models: ["local"], skills: {
      review: { version: "1.0.0", dependencies: { base: "^1.0.0" }, instructions: "Review" },
      base: { version: "1.0.0", dependencies: {}, instructions: "Base" },
    } }, async function* (_settings, input): AsyncGenerator<ChatEvent> {
      sent.push(structuredClone(input.messages));
      yield { contract_version: 1, type: "completed", finish_reason: "stop" };
    });
    client.start();
    const { thread } = await request(client, "thread/start", { model: "local", developerInstructions: "First" }) as { thread: { id: string } };
    await request(client, "thread/resume", { threadId: thread.id, developerInstructions: "Second" });
    const done = finished(client);
    await request(client, "turn/start", { threadId: thread.id, input: [{ type: "text", text: "Hello" }] });
    expect(await done).toBe("completed");
    expect(sent[0]).toMatchObject([
      { role: "system", content: "Second" }, { role: "system", content: "Base" },
      { role: "system", content: "Review" }, { role: "user", content: "Hello" },
    ]);
    await Effect.runPromise(client.stop());
  });

  it("streams text and forwards tools to the host before continuing the model", async () => {
    const sent: unknown[] = [];
    const client = new EngineAgentClient({ baseUrl: "http://localhost/v1", models: ["local"] }, async function* (_settings, input): AsyncGenerator<ChatEvent> {
      sent.push(structuredClone(input.messages));
      if (sent.length === 1) {
        yield { contract_version: 1, type: "tool_call_delta", call: {
          index: 0, id: "call-1", name: "tool_0", arguments_fragment: '{"path":"a.txt"}',
        } };
      } else {
        yield { contract_version: 1, type: "text_delta", text: "Done" };
      }
      yield { contract_version: 1, type: "completed", finish_reason: sent.length === 1 ? "tool_calls" : "stop" };
    });
    client.start();
    client.on("request", (call) => {
      expect(call.method).toBe("item/tool/call");
      expect(call.params).toMatchObject({ namespace: "openbot", tool: "read", arguments: { path: "a.txt" } });
      client.respond(call.id, { success: true, contentItems: [{ type: "inputText", text: "contents" }] });
    });
    const response = await request(client, "thread/start", {
      model: "local",
      dynamicTools: [{ type: "namespace", name: "openbot", tools: [
        { type: "function", name: "read", inputSchema: { type: "object" } },
      ] }],
    }) as { thread: { id: string } };
    const done = finished(client);
    await request(client, "turn/start", { threadId: response.thread.id, input: [{ type: "text", text: "Read" }] });
    expect(await done).toBe("completed");
    expect(sent).toHaveLength(2);
    expect(sent[1]).toEqual(expect.arrayContaining([expect.objectContaining({ role: "tool", tool_call_id: "call-1" })]));
    await Effect.runPromise(client.stop());
  });

  it("fails unknown tools without dispatching them", async () => {
    const client = new EngineAgentClient({ baseUrl: "http://localhost/v1", models: ["local"] }, async function* (): AsyncGenerator<ChatEvent> {
      yield { contract_version: 1, type: "tool_call_delta", call: {
        index: 0, id: "call-1", name: "unregistered", arguments_fragment: '{}',
      } };
      yield { contract_version: 1, type: "completed", finish_reason: "tool_calls" };
    });
    client.start();
    const onRequest = vi.fn();
    client.on("request", onRequest);
    const { thread } = await request(client, "thread/start", { model: "local" }) as { thread: { id: string } };
    const done = finished(client);
    await request(client, "turn/start", { threadId: thread.id, input: [{ type: "text", text: "hello" }] });
    expect(await done).toBe("failed");
    expect(onRequest).not.toHaveBeenCalled();
    await Effect.runPromise(client.stop());
  });

  it("rejects resuming an unknown thread when no history is available", async () => {
    const client = new EngineAgentClient({ baseUrl: "http://localhost/v1", models: ["local"] });
    client.start();
    await expect(request(client, "thread/resume", { threadId: "missing", model: "local" })).rejects.toThrow();
    await Effect.runPromise(client.stop());
  });
  it("restores persisted conversation messages after restarting the client", async () => {
    const historyByThread = new Map<string, ProviderHistoryFragment[]>();
    const history: AcpHistoryPersistence = {
      append: (threadId, fragment) => Effect.sync(() => {
        historyByThread.set(threadId, [...(historyByThread.get(threadId) ?? []), fragment]);
      }),
      read: (query, consume) => Effect.forEach(historyByThread.get(query.threadId) ?? [], consume).pipe(Effect.asVoid),
    };
    const first = new EngineAgentClient({ baseUrl: "http://localhost/v1", models: ["local"], history }, async function* (): AsyncGenerator<ChatEvent> {
      yield { contract_version: 1, type: "text_delta", text: "Answer" };
      yield { contract_version: 1, type: "completed", finish_reason: "stop" };
    });
    first.start();
    const { thread } = await request(first, "thread/start", { model: "local" }) as { thread: { id: string } };
    const done = finished(first);
    await request(first, "turn/start", { threadId: thread.id, input: [{ type: "text", text: "Question" }] });
    expect(await done).toBe("completed");
    await Effect.runPromise(first.stop());

    const messages: unknown[] = [];
    const second = new EngineAgentClient({ baseUrl: "http://localhost/v1", models: ["local"], history }, async function* (_settings, input): AsyncGenerator<ChatEvent> {
      messages.push(...input.messages);
      yield { contract_version: 1, type: "text_delta", text: "Again" };
      yield { contract_version: 1, type: "completed", finish_reason: "stop" };
    });
    second.start();
    await request(second, "thread/resume", { threadId: thread.id, model: "local" });
    const resumed = finished(second);
    await request(second, "turn/start", { threadId: thread.id, input: [{ type: "text", text: "Follow up" }] });
    expect(await resumed).toBe("completed");
    expect(messages).toEqual([
      { role: "user", content: "Question" },
      { role: "assistant", content: "Answer" },
      { role: "user", content: "Follow up" },
    ]);
    await Effect.runPromise(second.stop());
  });

  it("interrupts between stream events without publishing later text", async () => {
    let release!: () => void;
    let started!: () => void;
    const ready = new Promise<void>((resolve) => { started = resolve; });
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const client = new EngineAgentClient({ baseUrl: "http://localhost/v1", models: ["local"] }, async function* (): AsyncGenerator<ChatEvent> {
      started();
      await gate;
      yield { contract_version: 1, type: "text_delta", text: "late" };
      yield { contract_version: 1, type: "completed", finish_reason: "stop" };
    });
    const events: string[] = [];
    client.on("notification", (event) => events.push(event.method));
    client.start();
    const { thread } = await request(client, "thread/start", { model: "local" }) as { thread: { id: string } };
    const done = finished(client);
    await request(client, "turn/start", { threadId: thread.id, input: [{ type: "text", text: "hello" }] });
    await ready;
    await request(client, "turn/interrupt", { threadId: thread.id });
    release();
    expect(await done).toBe("interrupted");
    expect(events).not.toContain("item/agentMessage/delta");
    await Effect.runPromise(client.stop());
  });
});
