import { describe, expect, it, vi } from "vitest";
import { ServicesIdentity } from "./services-identity.js";

describe("Services identity", () => {
  it("allows free identity while requiring an active paid plan for hosted", async () => {
    const fetcher = vi.fn(async () => Response.json({
      valid: true, reason: "valid", tier: "free", status: "active",
    }));
    const identity = new ServicesIdentity("https://services.example", fetcher);
    expect((await identity.validate("token")).tier).toBe("free");
    expect(await identity.hasHosted("token")).toBe(false);
    expect(fetcher).toHaveBeenCalledWith("https://services.example/license/validate", expect.objectContaining({
      method: "POST", redirect: "error", body: JSON.stringify({ token: "token", version: "vectora-bot/0.1.0" }),
    }));
    fetcher.mockImplementation(async () => Response.json({ valid: true, reason: "valid", tier: "pro", status: "trial" }));
    expect(await identity.hasHosted("token")).toBe(true);
    fetcher.mockImplementation(async () => Response.json({ valid: false, reason: "not_found" }));
    expect(await identity.hasHosted("token")).toBe(false);
  });
  it("fails closed on unavailable Services and rejects unsafe URLs", async () => {
    expect(() => new ServicesIdentity("http://example.com")).toThrow();
    const identity = new ServicesIdentity("https://services.example", vi.fn(async () => new Response(null, { status: 503 })));
    await expect(identity.hasHosted("token")).rejects.toThrow("unavailable");
  });
});
