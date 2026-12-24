import { mkdtempSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CredentialVault, INTEGRATIONS, ServicesClient } from "./integrations.js";
import { ControlPanel } from "./panel.js";
import { SessionStore } from "./session-store.js";

let panel: ControlPanel | undefined;
let store: SessionStore | undefined;
afterEach(async () => { await panel?.close(); store?.close(); });

describe("integrations catalog and vault", () => {
  it("mirrors the Vectora catalog including OAuth products", () => {
    const ids = INTEGRATIONS.map((item) => item.id);
    for (const id of ["github", "gitlab", "google", "gmail", "slack", "telegram",
      "discord", "linear", "notion", "google-calendar", "youtube", "canva"])
      expect(ids).toContain(id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("stores credentials in a 0600 file", () => {
    const dir = mkdtempSync(join(tmpdir(), "vectora-vault-"));
    const vault = new CredentialVault(join(dir, "credentials.json"));
    vault.update((data) => {
      data.credentials.GITHUB_TOKEN = { value: "secret-value", source: "manual" };
    });
    expect(vault.load().credentials.GITHUB_TOKEN?.value).toBe("secret-value");
    if (process.platform !== "win32")
      expect(statSync(vault.path).mode & 0o777).toBe(0o600);
  });
});

describe("services client", () => {
  it("logs into the Vectora account and claims broker results one-shot", async () => {
    const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith("/license/agent-login"))
        return Response.json({ token: "account-token", tier: "pro", status: "active" });
      if (url.endsWith("/oauth/integrations/providers"))
        return Response.json({ providers: ["github", "google"] });
      if (url.endsWith("/oauth/integrations/github/start")) {
        const body = JSON.parse(String(init?.body)) as { claimHash: string };
        expect(body.claimHash).toMatch(/^[a-f0-9]{64}$/);
        return Response.json({ state: "a".repeat(64), authorizationUrl: "https://github.com/login/oauth/authorize" });
      }
      if (url.includes("/result/"))
        return Response.json({ provider: "github", accessToken: "oauth-token", refreshToken: null });
      return new Response(null, { status: 404 });
    });
    const client = new ServicesClient("https://services.example", fetcher as typeof fetch);
    await expect(client.accountLogin("bruno@example.com", "pw"))
      .resolves.toMatchObject({ token: "account-token", tier: "pro" });
    await expect(client.brokerProviders()).resolves.toEqual(new Set(["github", "google"]));
    const started = await client.brokerStart("github");
    await expect(client.brokerResult("github", started.state, started.verifier))
      .resolves.toMatchObject({ token: "oauth-token" });
  });
});

describe("panel account and integrations", () => {
  it("asks for account login, connects integrations and never returns secrets", async () => {
    store = new SessionStore(":memory:");
    const dir = mkdtempSync(join(tmpdir(), "vectora-panel-integrations-"));
    const credentialsPath = join(dir, "credentials.json");
    const fetcher = vi.fn(async (url: string) => {
      if (url.endsWith("/license/agent-login"))
        return Response.json({ token: "account-secret", tier: "pro", status: "active" });
      if (url.endsWith("/oauth/integrations/providers"))
        return Response.json({ providers: ["github"] });
      if (url.endsWith("/oauth/integrations/github/start"))
        return Response.json({ state: "b".repeat(64), authorizationUrl: "https://github.com/login/oauth/authorize" });
      if (url.includes("/result/"))
        return Response.json({ provider: "github", accessToken: "github-oauth-secret" });
      return new Response(null, { status: 404 });
    });
    panel = new ControlPanel({
      store, configPath: join(dir, "config.json"), token: "local-panel-token-123",
      servicesUrl: "https://services.example", credentialsPath,
      fetch: fetcher as typeof fetch,
    });
    const { port } = await panel.listen("127.0.0.1", 0);
    const base = `http://127.0.0.1:${port}`;
    const html = await (await fetch(base)).text();
    expect(html).toContain("Conta Vectora");
    expect(html).toContain("Integrações");
    const login = await fetch(`${base}/api/session`);
    const cookie = login.headers.get("set-cookie")!.split(";")[0]!;
    const { csrf } = await login.json() as { csrf: string };
    const headers = { Cookie: cookie, "Content-Type": "application/json", "X-Vectora-CSRF": csrf };
    expect(await (await fetch(`${base}/api/account`, { headers })).json())
      .toMatchObject({ connected: false });
    const account = await fetch(`${base}/api/account/login`, {
      method: "POST", headers,
      body: JSON.stringify({ email: "bruno@example.com", password: "pw" }),
    });
    const accountBody = await account.text();
    expect(account.status).toBe(200);
    expect(accountBody).not.toContain("account-secret");
    expect(JSON.parse(accountBody)).toMatchObject({ connected: true, tier: "pro" });

    const started = await (await fetch(`${base}/api/integrations/github/oauth/start`, {
      method: "POST", headers,
    })).json() as { state: string };
    await vi.waitFor(async () => {
      const status = await (await fetch(
        `${base}/api/integrations/github/oauth/status/${started.state}`, { headers })).json();
      expect(status).toMatchObject({ status: "connected" });
    });
    const list = await (await fetch(`${base}/api/integrations`, { headers })).text();
    expect(list).not.toContain("github-oauth-secret");
    const github = (JSON.parse(list).integrations as { id: string }[])
      .find((item) => item.id === "github");
    expect(github).toMatchObject({ connected: true, oauthConnected: true, oauthConfigured: true });

    const key = await fetch(`${base}/api/integrations/openai/key`, {
      method: "POST", headers, body: JSON.stringify({ value: "openai-secret" }),
    });
    expect(await key.text()).not.toContain("openai-secret");
    expect(readFileSync(credentialsPath, "utf8")).toContain("openai-secret");
    const removed = await fetch(`${base}/api/integrations/openai`, { method: "DELETE", headers });
    const openai = ((await removed.json()).integrations as { id: string }[])
      .find((item) => item.id === "openai");
    expect(openai).toMatchObject({ connected: false });
  });
});
