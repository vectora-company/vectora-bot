import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ControlPanel } from "./panel.js";
import { SessionStore } from "./session-store.js";

let panel: ControlPanel | undefined;
let store: SessionStore | undefined;
afterEach(async () => { await panel?.close(); store?.close(); });

describe("control panel", () => {
  it("requires auth, protects writes with CSRF, redacts secrets and has no chat route", async () => {
    store = new SessionStore(":memory:");
    const dir = mkdtempSync(join(tmpdir(), "vectora-panel-"));
    panel = new ControlPanel({
      store, configPath: join(dir, "config.json"), token: "local-panel-token-123",
    });
    const { port } = await panel.listen("127.0.0.1", 0);
    const base = `http://127.0.0.1:${port}`;
    expect((await fetch(`${base}/api/status`)).status).toBe(401);
    expect((await fetch(`${base}/api/chat`, { method: "POST" })).status).toBe(401);
    const login = await fetch(`${base}/api/login`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token: "local-panel-token-123" }),
    });
    expect(login.status).toBe(200);
    const cookie = login.headers.get("set-cookie")!.split(";")[0]!;
    const { csrf } = await login.json() as { csrf: string };
    const status = await fetch(`${base}/api/status`, { headers: { Cookie: cookie } });
    expect(await status.json()).toMatchObject({ mode: "self-hosted", chat: false });
    const configResponse = await fetch(`${base}/api/config`, { headers: { Cookie: cookie } });
    const config = await configResponse.json();
    expect(JSON.stringify(config)).not.toContain("local-panel-token");
    expect((await fetch(`${base}/api/config`, {
      method: "PUT", headers: { Cookie: cookie, "Content-Type": "application/json" },
      body: JSON.stringify(config),
    })).status).toBe(403);
    config.persona.name = "Akane do operador";
    const saved = await fetch(`${base}/api/config`, {
      method: "PUT",
      headers: { Cookie: cookie, "Content-Type": "application/json", "X-Vectora-CSRF": csrf },
      body: JSON.stringify(config),
    });
    expect(saved.status).toBe(200);
    expect((await saved.json()).persona.name).toBe("Akane do operador");
    expect((await fetch(`${base}/api/chat`, {
      method: "POST", headers: { Cookie: cookie },
    })).status).toBe(404);
    const home = await (await fetch(base)).text();
    expect(home).toContain("Não há chat aqui");
    expect(home).not.toContain("local-panel-token");
  });

  it("accepts a Services account token without forwarding panel data", async () => {
    store = new SessionStore(":memory:");
    const fetcher = vi.fn(async (_url: string, _init: RequestInit) => Response.json({
      valid: true, tier: "free", status: "active", reason: "ok",
    }));
    panel = new ControlPanel({
      store, configPath: join(mkdtempSync(join(tmpdir(), "vectora-panel-")), "config.json"),
      token: "local-panel-token-123", servicesUrl: "https://services.example",
      fetch: fetcher as unknown as typeof fetch,
    });
    const { port } = await panel.listen("127.0.0.1", 0);
    const login = await fetch(`http://127.0.0.1:${port}/api/login`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ accountToken: "account-token" }),
    });
    expect(login.status).toBe(200);
    expect(await login.json()).toMatchObject({ mode: "services" });
    expect(String(fetcher.mock.calls[0]?.[1]?.body)).not.toContain("config");
  });
});
