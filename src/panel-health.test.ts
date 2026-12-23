import { describe, expect, it } from "vitest";
import { HEALTH_TTL, readPanelHealth, reportChannelHealth } from "./panel-health.js";
import { SessionStore } from "./session-store.js";

describe("panel health", () => {
  it("distinguishes live, stale and missing measurements", () => {
    const store = new SessionStore(":memory:");
    const reporter = reportChannelHealth(store, "telegram", () => true);
    try {
      reporter.connection("connected");
      const current = readPanelHealth(store, Date.now());
      expect(current.channels.find(c => c.channel === "telegram")).toMatchObject({
        process: "running", connection: "connected",
      });
      expect(current.channels.find(c => c.channel === "slack")?.connection).toBe("unknown");
      expect(readPanelHealth(store, Date.now() + HEALTH_TTL + 1000).channels
        .find(c => c.channel === "telegram")?.connection).toBe("unknown");
      expect(current.engine.state).toBe("running");
      expect(current.queue).toMatchObject({ size: 0, oldestAt: null, ageMs: null });
      expect(current.channels.find(c => c.channel === "telegram")?.collection)
        .toMatchObject({ state: "fresh", source: "channel_heartbeat" });
      expect(current.channels.find(c => c.channel === "slack")?.collection.state).toBe("missing");
      store.enqueueOutbox("session", "turn", "response");
      expect(readPanelHealth(store, Date.now()).queue).toMatchObject(
        { size: 1, oldestAt: expect.any(Number), ageMs: expect.any(Number), unknownTimestamp: false });
    } finally { reporter.stop(); store.close(); }
  });
});
