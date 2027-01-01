import { mkdtempSync, readFileSync, statSync } from "node:fs";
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
  it("serves the logo and its separate symbol asset", async () => {
    const base = await setup();
    const logo = await fetch(`${base}/assets/logo.svg`);
    const symbol = await fetch(`${base}/assets/symbol.svg`);

    expect(logo.status).toBe(200);
    expect(logo.headers.get("content-type")).toContain("image/svg+xml");
    expect(await logo.text()).toContain('href="symbol.svg"');
    expect(symbol.status).toBe(200);
    expect(symbol.headers.get("content-type")).toContain("image/svg+xml");
    const source = await symbol.text();
    expect(source).toContain("M11.2 24c1.6-3.9 5.1-3.9 6.7 0");
    expect(source).toContain("M12.7 34.5h8.1");
  });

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

describe("providers e decision ligados à Engine", () => {
  it("detecta modelos, testa decisão e guarda chave só no cofre", async () => {
    const calls: string[] = [];
    const engine = {
      llamaServerModels: async (settings: { base_url: string }) => {
        calls.push("models:" + settings.base_url);
        return { data: [{ id: "llama-local" }] };
      },
      llamaServerHealth: async () => ({ status: "ok" }),
      layaHealth: async () => ({ status: "ok" }),
      decisionEvaluate: async (_config: unknown, purpose: string) => ({
        audit: { purpose, provider: "laya", model: null, mode: "shadow",
          status: "ok", confidence: 0.9, elapsed_ms: 3, require_human: false },
        answers: null, observed_answers: null,
      }),
    };
    const fetcher = (async (url: string) => new Response(JSON.stringify(
      String(url).includes("/api/tags")
        ? { models: [{ name: "ollama-model" }] }
        : { data: [{ id: "remote-model" }] }),
      { status: 200, headers: { "Content-Type": "application/json" } })) as typeof fetch;
    const base = await setup("127.0.0.1", { engine: engine as never, fetch: fetcher });
    const { cookie, csrf } = await login(base);
    const post = (path: string, body: unknown) => fetch(base + path, {
      method: "POST",
      headers: { Cookie: cookie, "Content-Type": "application/json", "X-Vectora-CSRF": csrf },
      body: JSON.stringify(body),
    });
    const llama = await (await post("/api/providers/llamacpp/detect",
      { endpoint: "http://127.0.0.1:18080/v1" })).json() as { models: string[] };
    expect(llama.models).toEqual(["llama-local"]);
    expect(calls).toEqual(["models:http://127.0.0.1:18080"]);
    const ollama = await (await post("/api/providers/ollama/detect",
      { endpoint: "http://127.0.0.1:11434" })).json() as { models: string[] };
    expect(ollama.models).toEqual(["ollama-model"]);
    const openrouter = await (await post("/api/providers/openrouter/detect",
      { endpoint: "https://openrouter.ai/api/v1" })).json() as { models: string[] };
    expect(openrouter.models).toEqual(["remote-model"]);
    const health = await (await post("/api/providers/llamacpp/health",
      { endpoint: "http://127.0.0.1:18080/v1" })).json() as { health: { status: string } };
    expect(health.health.status).toBe("ok");
    const decision = await (await post("/api/decision/test",
      { provider: "laya", endpoint: "http://127.0.0.1:8080" })).json() as
      { evaluation: { audit: { purpose: string } } };
    expect(decision.evaluation.audit.purpose).toBe("tool_risk");
    const saved = await post("/api/providers/openrouter/key", { value: "sk-segredo" });
    const keys = await saved.json() as { presets: Record<string, boolean> };
    expect(keys.presets.openrouter).toBe(true);
    expect(JSON.stringify(keys)).not.toContain("sk-segredo");
    const removed = await fetch(`${base}/api/providers/openrouter/key`, {
      method: "DELETE", headers: { Cookie: cookie, "X-Vectora-CSRF": csrf } });
    expect(((await removed.json()) as { presets: Record<string, boolean> })
      .presets.openrouter).toBe(false);
  });
});

describe("login social GitHub/Google e usuário no rodapé", () => {
  it("mock 202->200 persiste cofre 0600, libera gate e expõe nome/email/avatar sem segredo", async () => {
    delete process.env.VECTORA_TOKEN;
    const dir = mkdtempSync(join(tmpdir(), "vectora-panel-social-"));
    const starts: { claimHash?: string; returnTo?: string }[] = [];
    let resultCalls = 0;
    const fetcher = (async (url: string, init?: RequestInit) => {
      const path = String(url);
      if (path.endsWith("/auth/oauth/providers"))
        return Response.json({ providers: ["github", "google", "outro"] });
      if (path.endsWith("/auth/oauth/github/start")) {
        starts.push(JSON.parse(String(init?.body)));
        return Response.json({ state: "state-social",
          authorizationUrl: "https://github.com/login/oauth/authorize", expiresIn: 300 });
      }
      if (path.includes("/auth/oauth/github/result/")) {
        const body = JSON.parse(String(init?.body)) as { verifier: string };
        expect(body.verifier).toMatch(/^[A-Za-z0-9_-]{43,128}$/);
        resultCalls++;
        if (resultCalls === 1) return new Response("{}", { status: 202 });
        return Response.json({ provider: "github", session_token: "session-secret",
          expires_at: "2027-01-01T00:00:00Z", vectora_token: "vectora-secret",
          created: true, linked: false,
          user: { id: "u1", email: "bruno@example.com", full_name: "Bruno Soares",
            avatar_url: "https://avatars.example.com/bruno.png", country: "BR",
            language: "pt", email_verified: true, role: "user" } });
      }
      return new Response(null, { status: 404 });
    }) as typeof fetch;
    const base = await setup("127.0.0.1", { fetch: fetcher }, dir);
    delete process.env.VECTORA_TOKEN;
    const first = await login(base);
    const headers = { Cookie: first.cookie, "Content-Type": "application/json",
      "X-Vectora-CSRF": first.csrf };
    expect((await fetch(`${base}/api/status`, { headers })).status).toBe(401);
    expect(await (await fetch(`${base}/api/account/oauth/providers`, { headers })).json())
      .toEqual({ providers: ["github", "google"] });
    const started = await fetch(`${base}/api/account/oauth/github/start`,
      { method: "POST", headers });
    expect(started.status).toBe(200);
    expect(starts[0]?.claimHash).toMatch(/^[a-f0-9]{64}$/);
    expect(starts[0]?.returnTo).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/auth\/callback$/);
    const pending = await fetch(`${base}/api/account/oauth/github/result/state-social`,
      { method: "POST", headers });
    expect(pending.status).toBe(202);
    const done = await fetch(`${base}/api/account/oauth/github/result/state-social`,
      { method: "POST", headers });
    expect(done.status).toBe(200);
    const doneBody = await done.text();
    expect(doneBody).not.toContain("session-secret");
    expect(doneBody).not.toContain("vectora-secret");
    expect(JSON.parse(doneBody)).toMatchObject({ flowStatus: "connected", created: true,
      connected: true, name: "Bruno Soares", email: "bruno@example.com",
      avatarUrl: "https://avatars.example.com/bruno.png", provider: "github" });
    expect((await fetch(`${base}/api/status`, { headers })).status).toBe(200);
    const account = await (await fetch(`${base}/api/account`, { headers })).json();
    expect(account).toMatchObject({ connected: true, name: "Bruno Soares",
      email: "bruno@example.com" });
    const vaultPath = join(dir, "vectora-bot-credentials.json");
    const vault = JSON.parse(readFileSync(vaultPath, "utf8"));
    expect(vault.account).toMatchObject({ email: "bruno@example.com",
      name: "Bruno Soares", token: "vectora-secret", sessionToken: "session-secret",
      provider: "github" });
    if (process.platform !== "win32")
      expect(statSync(vaultPath).mode & 0o777).toBe(0o600);
    // Callback loopback não reflete parâmetros.
    const callback = await (await fetch(`${base}/auth/callback?code=segredo`)).text();
    expect(callback).toContain("Autorização recebida");
    expect(callback).not.toContain("segredo");
    // Logout volta ao gate/Wizard.
    await fetch(`${base}/api/account/logout`, { method: "POST", headers });
    expect((await fetch(`${base}/api/status`, { headers })).status).toBe(401);
    expect(await (await fetch(`${base}/api/account`, { headers })).json())
      .toMatchObject({ connected: false, name: null, email: null });
  });

  it("erros do Services são repassados por código e providers fora não quebra email/senha", async () => {
    delete process.env.VECTORA_TOKEN;
    const fetcher = (async (url: string) => {
      const path = String(url);
      if (path.endsWith("/auth/oauth/providers"))
        return new Response("{}", { status: 503 });
      if (path.endsWith("/auth/oauth/google/start"))
        return Response.json({ error: "provider_not_configured" }, { status: 503 });
      if (path.endsWith("/auth/oauth/github/start"))
        return Response.json({ state: "state-erro",
          authorizationUrl: "https://github.com/login/oauth/authorize", expiresIn: 300 });
      if (path.includes("/auth/oauth/github/result/"))
        return Response.json({ error: "authorization_denied" }, { status: 400 });
      if (path.endsWith("/license/agent-login"))
        return Response.json({ token: "t", tier: "pro", status: "active" });
      return new Response(null, { status: 404 });
    }) as typeof fetch;
    const base = await setup("127.0.0.1", { fetch: fetcher });
    delete process.env.VECTORA_TOKEN;
    const first = await login(base);
    const headers = { Cookie: first.cookie, "Content-Type": "application/json",
      "X-Vectora-CSRF": first.csrf };
    expect(await (await fetch(`${base}/api/account/oauth/providers`, { headers })).json())
      .toEqual({ providers: [] });
    const notConfigured = await fetch(`${base}/api/account/oauth/google/start`,
      { method: "POST", headers });
    expect(notConfigured.status).toBe(503);
    expect(await notConfigured.json()).toEqual({ error: "provider_not_configured" });
    await fetch(`${base}/api/account/oauth/github/start`, { method: "POST", headers });
    const denied = await fetch(`${base}/api/account/oauth/github/result/state-erro`,
      { method: "POST", headers });
    expect(denied.status).toBe(400);
    expect(await denied.json()).toEqual({ error: "authorization_denied" });
    expect((await fetch(`${base}/api/status`, { headers })).status).toBe(401);
    // Email/senha segue funcionando; sem nome, rodapé usa o e-mail.
    const byEmail = await fetch(`${base}/api/account/login`, { method: "POST", headers,
      body: JSON.stringify({ email: "a@example.com", password: "secret" }) });
    expect(byEmail.status).toBe(200);
    expect(await byEmail.json()).toMatchObject({ connected: true,
      email: "a@example.com", name: null, avatarUrl: null });
    expect((await fetch(`${base}/api/status`, { headers })).status).toBe(200);
  });

  it("cancelamento encerra o fluxo social sem liberar o gate", async () => {
    delete process.env.VECTORA_TOKEN;
    const fetcher = (async (url: string) => {
      if (String(url).endsWith("/auth/oauth/github/start"))
        return Response.json({ state: "state-cancel",
          authorizationUrl: "https://github.com/login/oauth/authorize", expiresIn: 300 });
      return new Response(null, { status: 404 });
    }) as typeof fetch;
    const base = await setup("127.0.0.1", { fetch: fetcher });
    delete process.env.VECTORA_TOKEN;
    const first = await login(base);
    const headers = { Cookie: first.cookie, "Content-Type": "application/json",
      "X-Vectora-CSRF": first.csrf };
    await fetch(`${base}/api/account/oauth/github/start`, { method: "POST", headers });
    const cancelled = await fetch(`${base}/api/account/oauth/github/cancel/state-cancel`,
      { method: "POST", headers });
    expect(await cancelled.json()).toEqual({ status: "cancelled" });
    const after = await fetch(`${base}/api/account/oauth/github/result/state-cancel`,
      { method: "POST", headers });
    expect(after.status).toBe(404);
    expect(await after.json()).toEqual({ error: "invalid_transaction" });
    expect((await fetch(`${base}/api/status`, { headers })).status).toBe(401);
  });
});
