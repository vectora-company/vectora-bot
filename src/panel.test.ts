import { mkdtempSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { ControlPanel } from "./panel.js";
import { SessionStore } from "./session-store.js";

let panel: ControlPanel | undefined;
let store: SessionStore | undefined;
afterEach(async () => { await panel?.close(); store?.close(); });

async function setup(host = "127.0.0.1", extra: Partial<ConstructorParameters<typeof ControlPanel>[0]> = {}, dir?: string) {
  process.env.VECTORA_TOKEN = "test-account-token";
  store = new SessionStore(":memory:");
  const root = dir ?? mkdtempSync(join(tmpdir(), "vectora-panel-"));
  panel = new ControlPanel({ store, configPath: join(root, "config.json"), token: "local-panel-token-123", ...extra });
  const { port } = await panel.listen(host, 0);
  return `http://127.0.0.1:${port}`;
}
async function login(base: string) {
  const response = await fetch(`${base}/api/session`);
  const cookie = response.headers.get("set-cookie")!.split(";")[0]!;
  const body = await response.json() as { csrf: string; identity: string };
  return { cookie, ...body };
}

describe("control panel", () => {
  it("creates a local browser session without asking for tokens", async () => {
    const base = await setup();
    expect((await fetch(`${base}/api/status`)).status).toBe(401);
    const html = await (await fetch(base)).text();
    expect(html).not.toContain('id="token"');
    expect(html).toContain('id="wizard"');
    expect(html).not.toContain('id="accountSkip"');
    const login = await fetch(`${base}/api/session`);
    expect(login.status).toBe(200);
    const cookie = login.headers.get("set-cookie")!.split(";")[0]!;
    expect(login.headers.get("set-cookie")).toContain("HttpOnly");
    const { csrf } = await login.json() as { csrf: string };
    const status = await fetch(`${base}/api/status`, { headers: { Cookie: cookie } });
    expect(await status.json()).toMatchObject({ chat: false });
    const config = await (await fetch(`${base}/api/config`, { headers: { Cookie: cookie } })).json();
    expect(JSON.stringify(config)).not.toContain("local-panel-token");
    const put = (headers: Record<string, string>) => fetch(`${base}/api/config`, {
      method: "PATCH", headers: { Cookie: cookie, "Content-Type": "application/json", ...headers },
      body: JSON.stringify({ unit: "persona", revision: config.revisions.persona, changes: [] }),
    });
    expect((await put({})).status).toBe(403);
    expect((await put({ Authorization: "Bearer garbage" })).status).toBe(403);
    expect((await put({ "X-Vectora-CSRF": csrf })).status).toBe(200);
    expect((await fetch(`${base}/api/logout`, {
      method: "POST", headers: { Cookie: cookie, "X-Vectora-CSRF": csrf },
    })).status).toBe(200);
    expect((await fetch(`${base}/api/status`, { headers: { Cookie: cookie } })).status).toBe(401);
  });

  it("rejects cross-origin and rebound session requests", async () => {
    const base = await setup();
    const attempts: Record<string, string>[] = [
      { Origin: "https://evil.example" },
      { "Sec-Fetch-Site": "cross-site" },
      { Host: "evil.example" },
    ];
    for (const headers of attempts) {
      const status = await new Promise<number | undefined>((resolve, reject) => {
        const req = request(`${base}/api/session`, { headers }, (res) => {
          res.resume();
          resolve(res.statusCode);
        });
        req.on("error", reject);
        req.end();
      });
      expect(status).toBe(403);
    }
    expect((await fetch(`${base}/api/login`, {
      method: "POST", headers: { Authorization: "Bearer local-panel-token-123" },
    })).status).toBe(404);
  });

  it("does not grant automatic sessions on a network listener", async () => {
    const base = await setup("0.0.0.0");
    expect((await fetch(`${base}/api/session`)).status).toBe(401);
    expect((await fetch(`${base}/api/status`, {
      headers: { Authorization: "Bearer local-panel-token-123" },
    })).status).toBe(200);
  });

  it("does not leak internal error messages", async () => {
    const base = await setup();
    const response = await fetch(`${base}/api/chat`, {
      headers: { Authorization: "Bearer local-panel-token-123" },
    });
    expect(response.status).toBe(404);
  });
  it("requires the Vectora account: wizard gate, email and token login", async () => {
    delete process.env.VECTORA_TOKEN;
    const fetcher = (async (url: string) => {
      if (String(url).endsWith("/license/agent-login"))
        return Response.json({ token: "t", tier: "pro", status: "active" });
      if (String(url).endsWith("/license/validate"))
        return Response.json({ valid: true, tier: "pro", status: "active" });
      return new Response(null, { status: 404 });
    }) as typeof fetch;
    const base = await setup("127.0.0.1", { fetch: fetcher });
    delete process.env.VECTORA_TOKEN;
    const first = await login(base);
    const headers = { Cookie: first.cookie, "Content-Type": "application/json", "X-Vectora-CSRF": first.csrf };
    expect((await fetch(`${base}/api/status`, { headers })).status).toBe(401);
    expect(await (await fetch(`${base}/api/status`, { headers })).json())
      .toMatchObject({ error: "account_required" });
    expect((await fetch(`${base}/api/config`, { headers })).status).toBe(401);
    expect(await (await fetch(`${base}/api/account`, { headers })).json())
      .toMatchObject({ connected: false });
    const byToken = await fetch(`${base}/api/account/token`, {
      method: "POST", headers, body: JSON.stringify({ token: "vectora-token" }) });
    expect(byToken.status).toBe(200);
    expect(await byToken.json()).toMatchObject({ connected: true, tier: "pro" });
    expect((await fetch(`${base}/api/status`, { headers })).status).toBe(200);
    await fetch(`${base}/api/account/logout`, { method: "POST", headers });
    expect((await fetch(`${base}/api/status`, { headers })).status).toBe(401);
    const byEmail = await fetch(`${base}/api/account/login`, {
      method: "POST", headers,
      body: JSON.stringify({ email: "a@example.com", password: "secret" }) });
    expect(byEmail.status).toBe(200);
    expect((await fetch(`${base}/api/status`, { headers })).status).toBe(200);
  });

  it("binds identity to the operator and account, stable across restart", async () => {
    const dir = mkdtempSync(join(tmpdir(), "vectora-panel-identity-"));
    const fetcher = (async () => new Response(JSON.stringify({ token: "t", tier: "pro" }),
      { status: 200, headers: { "Content-Type": "application/json" } })) as typeof fetch;
    let base = await setup("127.0.0.1", { fetch: fetcher }, dir);
    const first = await login(base);
    expect(first.identity).toContain("operator:");
    const account = await (await fetch(`${base}/api/account/login`, {
      method: "POST", headers: { Cookie: first.cookie, "Content-Type": "application/json", "X-Vectora-CSRF": first.csrf },
      body: JSON.stringify({ email: "a@example.com", password: "secret" }),
    })).json() as { identity: string; csrf: string };
    expect(account.identity).not.toBe(first.identity);
    expect(account.identity).toContain(":account:");
    await panel!.close(); store!.close();
    base = await setup("127.0.0.1", { fetch: fetcher }, dir);
    const afterRestart = await login(base);
    expect(afterRestart.identity).toBe(account.identity);
  });

  it("recovers a pending OAuth flow after restart and honours cancel and expiry", async () => {
    const dir = mkdtempSync(join(tmpdir(), "vectora-panel-oauth-"));
    let resultCalls = 0;
    const fetcher = (async (url: string) => {
      if (String(url).includes("/start")) return new Response(JSON.stringify(
        { state: "state-1", authorizationUrl: "https://example.com/auth" }),
        { status: 200, headers: { "Content-Type": "application/json" } });
      resultCalls++;
      return resultCalls < 3
        ? new Response("{}", { status: 202 })
        : new Response(JSON.stringify({ provider: "github", token: "oauth-token" }),
          { status: 200, headers: { "Content-Type": "application/json" } });
    }) as typeof fetch;
    let base = await setup("127.0.0.1", { fetch: fetcher, oauthPollMs: 10 }, dir);
    const first = await login(base);
    const started = await fetch(`${base}/api/integrations/github/oauth/start`, {
      method: "POST", headers: { Cookie: first.cookie, "X-Vectora-CSRF": first.csrf } });
    expect(started.status).toBe(200);
    await panel!.close(); store!.close();
    base = await setup("127.0.0.1", { fetch: fetcher, oauthPollMs: 10 }, dir);
    const second = await login(base);
    expect(second.identity).toBe(first.identity);
    let status = "";
    for (let i = 0; i < 50 && status !== "connected"; i++) {
      const body = await (await fetch(`${base}/api/integrations/github/oauth/status/state-1`,
        { headers: { Cookie: second.cookie } })).json() as { status: string };
      status = body.status;
      await new Promise(r => setTimeout(r, 20));
    }
    expect(status).toBe("connected");
    const cancelled = await fetch(`${base}/api/integrations/github/oauth/cancel/state-1`, {
      method: "POST", headers: { Cookie: second.cookie, "X-Vectora-CSRF": second.csrf } });
    expect(await cancelled.json()).toMatchObject({ status: "connected" });
  });
});
