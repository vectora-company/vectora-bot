import { generateKeyPairSync, verify } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { createAppJwt, GitHubAppResolver } from "./github-app.js";

const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const pem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();

describe("GitHub App credentials", () => {
  it("signs a short-lived app JWT", () => {
    const [header, payload, signature] = createAppJwt("123", privateKey, 1_000_000).split(".");
    expect(JSON.parse(Buffer.from(payload!, "base64url").toString())).toEqual({ iat: 940, exp: 1540, iss: "123" });
    expect(verify("RSA-SHA256", Buffer.from(`${header}.${payload}`), publicKey, Buffer.from(signature!, "base64url"))).toBe(true);
  });
  it("checks allowlists and installation ownership before issuing scoped tokens", async () => {
    const calls: { url: string; init?: RequestInit }[] = [];
    const fetchMock = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      const path = String(url);
      calls.push({ url: path, init });
      if (path.endsWith("/installation")) return Response.json({ id: 7 });
      if (path.endsWith("/access_tokens")) return Response.json({ token: "scoped", expires_at: new Date(4_000_000).toISOString() });
      if (path.endsWith("/app")) return Response.json({ slug: "my-app" });
      if (path.endsWith("/users/my-app%5Bbot%5D")) return Response.json({ id: 99 });
      if (path.endsWith("/pulls/1")) return Response.json({ number: 1 });
      throw new Error("unexpected request");
    });
    const resolver = new GitHubAppResolver({ appId: "123", privateKey: pem,
      repositories: ["owner/repo"], installations: [7, 8], now: () => 1_000_000, fetch: fetchMock as unknown as typeof fetch });
    expect(await resolver.resolve(7, "owner/other")).toBeNull();
    expect(await resolver.resolve(9, "owner/repo")).toBeNull();
    expect(calls).toHaveLength(0);
    expect(await resolver.resolve(8, "owner/repo")).toBeNull();
    const client = await resolver.resolve(7, "owner/repo");
    expect(client?.botUserId).toBe(99);
    const issue = calls.find((call) => call.url.endsWith("/access_tokens"));
    expect(JSON.parse(String(issue?.init?.body))).toEqual({ repositories: ["repo"], permissions: { pull_requests: "write", issues: "write", contents: "read", checks: "read", statuses: "read" } });
    await client?.request("/repos/owner/repo/pulls/1");
    expect(new Headers(calls.at(-1)?.init?.headers).get("authorization")).toBe("Bearer scoped");
    expect(() => client?.request("/repos/owner/other/pulls/1")).toThrow();
    await resolver.resolve(7, "owner/repo");
    expect(calls.filter((call) => call.url.endsWith("/access_tokens"))).toHaveLength(1);
  });
});
