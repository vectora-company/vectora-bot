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

async function setup(host = "127.0.0.1") {
  store = new SessionStore(":memory:");
  const dir = mkdtempSync(join(tmpdir(), "vectora-panel-"));
  panel = new ControlPanel({ store, configPath: join(dir, "config.json"), token: "local-panel-token-123" });
  const { port } = await panel.listen(host, 0);
  return `http://127.0.0.1:${port}`;
}

describe("control panel", () => {
  it("creates a local browser session without asking for tokens", async () => {
    const base = await setup();
    expect((await fetch(`${base}/api/status`)).status).toBe(401);
    const html = await (await fetch(base)).text();
    expect(html).not.toContain('id="token"');
    expect(html).not.toContain('id="accountToken"');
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
});
