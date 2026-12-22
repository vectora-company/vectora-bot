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

  it("never lets a Services account replace the local operator token", async () => {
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
    const login = (body: unknown) => fetch(`http://127.0.0.1:${port}/api/login`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    // Conta free válida sozinha não vira admin do painel.
    expect((await login({ accountToken: "account-token" })).status).toBe(401);
    expect((await login({ token: "wrong-token-123456", accountToken: "account-token" })).status).toBe(401);
    const ok = await login({ token: "local-panel-token-123", accountToken: "account-token" });
    expect(ok.status).toBe(200);
    expect(await ok.json()).toMatchObject({ mode: "services" });
    expect(String(fetcher.mock.calls[0]?.[1]?.body)).not.toContain("config");
  });

  it("only waives CSRF for a valid bearer, rate-limits login, logs out and reports real queues", async () => {
    store = new SessionStore(":memory:");
    store.db.exec(`CREATE TABLE vectora_bot_review_jobs (
      job_key TEXT PRIMARY KEY, input TEXT NOT NULL, state TEXT NOT NULL DEFAULT 'pending',
      attempts INTEGER NOT NULL DEFAULT 0, available_at INTEGER NOT NULL,
      owner TEXT, lease_until INTEGER NOT NULL DEFAULT 0, error TEXT)`);
    store.db.prepare("INSERT INTO vectora_bot_review_jobs(job_key,input,state,available_at) VALUES ('k','{}','pending',0)").run();
    store.db.prepare("INSERT INTO host_sessions(id) VALUES (?)")
      .run(JSON.stringify(["op", "telegram", "u1", "t1"]));
    store.db.prepare("INSERT INTO host_sessions(id) VALUES (?)")
      .run(JSON.stringify(["op", "evil;DROP TABLE host_turns", "u2", "t2"]));
    const dir = mkdtempSync(join(tmpdir(), "vectora-panel-"));
    panel = new ControlPanel({ store, configPath: join(dir, "config.json"), token: "local-panel-token-123" });
    const { port } = await panel.listen("127.0.0.1", 0);
    const base = `http://127.0.0.1:${port}`;
    const login = await fetch(`${base}/api/login`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token: "local-panel-token-123" }),
    });
    const cookie = login.headers.get("set-cookie")!.split(";")[0]!;
    const { csrf } = await login.json() as { csrf: string };
    const status = await (await fetch(`${base}/api/status`, { headers: { Cookie: cookie } })).json();
    expect(status.queuedReviews).toBe(1);
    expect(status.usage).toMatchObject({ totalTokens: 0, calls: 0 });
    expect(status.channels.map((c: { channel: string }) => c.channel)).toEqual(["telegram"]);
    const config = await (await fetch(`${base}/api/config`, { headers: { Cookie: cookie } })).json();
    // Authorization qualquer ao lado do cookie não dispensa CSRF.
    expect((await fetch(`${base}/api/config`, {
      method: "PUT",
      headers: { Cookie: cookie, "Content-Type": "application/json", Authorization: "Bearer garbage" },
      body: JSON.stringify(config),
    })).status).toBe(403);
    // Bearer válido dispensa CSRF.
    expect((await fetch(`${base}/api/config`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Authorization: "Bearer local-panel-token-123" },
      body: JSON.stringify(config),
    })).status).toBe(200);
    expect((await fetch(`${base}/api/logout`, {
      method: "POST", headers: { Cookie: cookie, "X-Vectora-CSRF": csrf },
    })).status).toBe(200);
    expect((await fetch(`${base}/api/status`, { headers: { Cookie: cookie } })).status).toBe(401);
    for (let i = 0; i < 10; i++) {
      expect((await fetch(`${base}/api/login`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: "wrong" }),
      })).status).toBe(401);
    }
    expect((await fetch(`${base}/api/login`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token: "local-panel-token-123" }),
    })).status).toBe(429);
  });

  it("does not leak internal error messages in 500 responses", async () => {
    store = new SessionStore(":memory:");
    const dir = mkdtempSync(join(tmpdir(), "vectora-panel-"));
    panel = new ControlPanel({ store, configPath: dir, token: "local-panel-token-123" });
    const { port } = await panel.listen("127.0.0.1", 0);
    const response = await fetch(`http://127.0.0.1:${port}/api/config`, {
      headers: { Authorization: "Bearer local-panel-token-123" },
    });
    expect(response.status).toBe(500);
    const text = await response.text();
    expect(text).not.toContain(dir);
    expect(JSON.parse(text)).toEqual({ error: "erro interno" });
  });
});
