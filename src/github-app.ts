import { createSign, createPrivateKey, type KeyObject } from "node:crypto";
import { z } from "zod";
import type { InstallationClient } from "./github.js";

const repoPattern = /^[a-zA-Z0-9][a-zA-Z0-9-]{0,38}\/[a-zA-Z0-9_.-]{1,100}$/;
const installationSchema = z.object({ id: z.number().int().positive() });
const tokenSchema = z.object({ token: z.string().min(1), expires_at: z.string() });
const appSchema = z.object({ slug: z.string().regex(/^[a-zA-Z0-9-]+$/) });
const userSchema = z.object({ id: z.number().int().positive() });
const api = "https://api.github.com";

export function createAppJwt(appId: string, privateKey: KeyObject, now = Date.now()): string {
  const seconds = Math.floor(now / 1000);
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const unsigned = `${encode({ alg: "RS256", typ: "JWT" })}.${encode({ iat: seconds - 60, exp: seconds + 540, iss: appId })}`;
  const signature = createSign("RSA-SHA256").update(unsigned).end().sign(privateKey).toString("base64url");
  return `${unsigned}.${signature}`;
}

/** GitHub App authentication with explicit repository and installation allowlists. */
export class GitHubAppResolver {
  readonly #key: KeyObject;
  readonly #repositories: Set<string>;
  readonly #installations: Set<number>;
  readonly #tokens = new Map<string, { token: string; expires: number }>();
  #botId: number | undefined;
  #botLogin: string | undefined;

  constructor(private readonly options: {
    appId: string; privateKey: string; repositories: readonly string[];
    installations: readonly number[]; fetch?: typeof fetch; now?: () => number;
  }) {
    if (!/^\d+$/.test(options.appId) || !options.repositories.length || !options.installations.length ||
        options.repositories.some((repo) => !repoPattern.test(repo) || [".", ".."].includes(repo.split("/")[1] ?? "")) ||
        options.installations.some((id) => !Number.isSafeInteger(id) || id <= 0)) {
      throw new Error("Invalid GitHub App configuration");
    }
    this.#key = createPrivateKey(options.privateKey);
    if (this.#key.asymmetricKeyType !== "rsa") throw new Error("GitHub App requires an RSA key");
    this.#repositories = new Set(options.repositories.map((repo) => repo.toLowerCase()));
    this.#installations = new Set(options.installations);
  }

  async #request(path: string, token: string, init?: RequestInit): Promise<Response> {
    return (this.options.fetch ?? fetch)(`${api}${path}`, { ...init, redirect: "error",
      signal: AbortSignal.timeout(30_000), headers: { Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28", Authorization: `Bearer ${token}`, ...Object.fromEntries(new Headers(init?.headers)) } });
  }

  async #json(response: Response): Promise<unknown> {
    if (!response.ok) throw new Error("GitHub App API request failed");
    // Bound even error-free API responses before parsing.
    const reader = response.body?.getReader();
    if (!reader) throw new Error("Empty GitHub App response");
    const chunks: Uint8Array[] = [];
    let length = 0;
    try {
      for (;;) {
        const part = await reader.read();
        if (part.done) break;
        length += part.value.byteLength;
        if (length > 64 * 1024) { await reader.cancel(); throw new Error("GitHub App response too large"); }
        chunks.push(part.value);
      }
    } finally { reader.releaseLock(); }
    return JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
  }

  /** Login do bot derivado do slug do GitHub App (sem depender de env). */
  async botLogin(): Promise<string> {
    if (!this.#botLogin) {
      const jwt = createAppJwt(this.#appId(), this.#key);
      const app = appSchema.parse(await this.#json(await this.#request("/app", jwt)));
      this.#botLogin = `${app.slug}[bot]`;
    }
    return this.#botLogin;
  }
  #appId(): string { return this.options.appId; }

  resolve = async (installationId: number, repository: string): Promise<InstallationClient | null> => {
    const normalized = repository.toLowerCase();
    if (!this.#installations.has(installationId) || !this.#repositories.has(normalized)) return null;
    const now = (this.options.now ?? Date.now)();
    const jwt = createAppJwt(this.options.appId, this.#key, now);
    const path = `/repos/${repository.split("/").map(encodeURIComponent).join("/")}/installation`;
    const installation = await this.#request(path, jwt);
    if (installation.status === 403 || installation.status === 404) return null;
    if (installationSchema.parse(await this.#json(installation)).id !== installationId) return null;
    const cacheKey = `${installationId}:${normalized}`;
    let cached = this.#tokens.get(cacheKey);
    if (!cached || cached.expires < now + 60_000) {
      const issued = tokenSchema.parse(await this.#json(await this.#request(
        `/app/installations/${installationId}/access_tokens`, jwt, { method: "POST",
          headers: { "Content-Type": "application/json" }, body: JSON.stringify({
            repositories: [repository.split("/")[1]], permissions: { pull_requests: "write", issues: "write", contents: "read", checks: "read", statuses: "read" },
          }) },
      )));
      const expires = Date.parse(issued.expires_at);
      if (!Number.isFinite(expires) || expires <= now) throw new Error("Invalid GitHub token expiry");
      cached = { token: issued.token, expires };
      this.#tokens.set(cacheKey, cached);
    }
    if (this.#botId === undefined) {
      const app = appSchema.parse(await this.#json(await this.#request("/app", jwt)));
      this.#botLogin = `${app.slug}[bot]`;
      const user = userSchema.parse(await this.#json(await this.#request(`/users/${encodeURIComponent(this.#botLogin)}`, cached.token)));
      this.#botId = user.id;
    }
    const token = cached.token;
    return { botUserId: this.#botId, botLogin: this.#botLogin, request: (url, init) => {
      const prefix = `/repos/${repository.split("/").map(encodeURIComponent).join("/")}/`;
      if (!url.startsWith(prefix) || url.includes("..") || url.includes("\\") || /%2e|%2f|%5c/i.test(url)) throw new Error("Invalid GitHub path");
      return this.#request(url, token, init);
    } };
  };
}
