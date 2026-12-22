import { beforeEach, describe, expect, it } from "vitest";
import { createEngineReviewer } from "./engine-review.js";

const state = { delta: "Finding", finish: true, stops: 0 };
const fakeEngine = {
  chatContractVersion: () => 1,
  chatStream: () => {
    let step = 0;
    return {
      [Symbol.asyncIterator]() {
        return {
          async next() {
            step++;
            if (step === 1) {
              return { done: false, value: { contract_version: 1, type: "text_delta", text: state.delta } };
            }
            if (!state.finish) await new Promise(() => {});
            if (step === 2) {
              return { done: false, value: { contract_version: 1, type: "completed" } };
            }
            return { done: true, value: undefined };
          },
          async return() {
            state.stops++;
            return { done: true, value: undefined };
          },
        };
      },
    };
  },
} as never;
const target = { repository: "owner/repo", pullRequest: 2, headSha: "a".repeat(40), title: "PR", diff: "+x" };
const reviewer = () => createEngineReviewer({ baseUrl: "http://localhost", models: ["model"] }, "model", fakeEngine);
beforeEach(() => { state.delta = "Finding"; state.finish = true; state.stops = 0; });
describe("Engine review adapter", () => {
  it("collects the completed review and closes the stream", async () => {
    expect(await reviewer()(target, new AbortController().signal)).toEqual({ summary: "Finding", verdict: "comment", findings: [] });
    expect(state.stops).toBe(1);
  });
  it("rejects oversized output and closes the stream", async () => {
    state.delta = "x".repeat(120_001);
    await expect(reviewer()(target, new AbortController().signal)).rejects.toThrow("comment limit");
    expect(state.stops).toBe(1);
  });
  it("cancels an unfinished stream", async () => {
    state.finish = false;
    const controller = new AbortController();
    const result = reviewer()(target, controller.signal);
    await new Promise((resolve) => setTimeout(resolve, 0));
    controller.abort();
    await expect(result).rejects.toThrow("aborted");
    expect(state.stops).toBe(1);
  });
});
