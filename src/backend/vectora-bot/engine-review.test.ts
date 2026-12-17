import { beforeEach, describe, expect, it, vi } from "vitest";
import { createEngineReviewer } from "./engine-review";

const state = vi.hoisted(() => ({ delta: "Finding", finish: true, stops: 0 }));
vi.mock("../agent/engine-agent-client", async () => {
  const { EventEmitter } = await import("node:events");
  const { Effect } = await import("effect");
  return { EngineAgentClient: class extends EventEmitter {
    start() {}
    stop() { return Effect.sync(() => { state.stops++; }); }
    request(method: string, params: { clientTurnId?: string }) {
      if (method === "thread/start") return Effect.succeed({ thread: { id: "thread-1" } });
      return Effect.sync(() => {
        const common = { threadId: "thread-1", turnId: params.clientTurnId };
        queueMicrotask(() => {
          this.emit("notification", { method: "item/agentMessage/delta", params: { ...common, delta: state.delta } });
          if (state.finish) this.emit("notification", { method: "turn/completed", params: { ...common, turn: { status: "completed" } } });
        });
      });
    }
  } };
});
const target = { repository: "owner/repo", pullRequest: 2, headSha: "a".repeat(40), title: "PR", diff: "+x" };
const reviewer = () => createEngineReviewer({ baseUrl: "http://localhost", models: ["model"] }, "model");
beforeEach(() => { state.delta = "Finding"; state.finish = true; state.stops = 0; });
describe("Engine review adapter", () => {
  it("collects the completed review and stops the client", async () => {
    expect(await reviewer()(target, new AbortController().signal)).toEqual({ summary: "Finding" });
    expect(state.stops).toBe(1);
  });
  it("rejects oversized output and stops the client", async () => {
    state.delta = "x".repeat(60_001);
    await expect(reviewer()(target, new AbortController().signal)).rejects.toThrow("comment limit");
    expect(state.stops).toBe(1);
  });
  it("cancels an unfinished turn", async () => {
    state.finish = false;
    const controller = new AbortController();
    const result = reviewer()(target, controller.signal);
    await new Promise((resolve) => setTimeout(resolve, 0));
    controller.abort();
    await expect(result).rejects.toThrow("aborted");
    expect(state.stops).toBe(1);
  });
});
