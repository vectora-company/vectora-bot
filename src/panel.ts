// Painel de controle local: configuração e monitoramento, nunca chat.
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { readPanelHealth } from "./panel-health.js";
import { loadBotConfig } from "./bot-config.js";
import { applyConfigPatch, ConfigConflict, revisions, type ConfigPatch } from "./config-revision.js";
import type { SessionStore } from "./session-store.js";
import { VERSION } from "./version.js";
import { panelLocale, renderPanel } from "./panel-ui.js";
import {
  CredentialVault, INTEGRATIONS, ServicesClient, ServicesError,
  integrationById, oauthTokenVariable,
} from "./integrations.js";

export interface PanelOptions {
  store: SessionStore;
  configPath: string;
  token: string;
  servicesUrl?: string;
  /** Endereço privado explicitamente autorizado para sessão do painel. */
  trustedPrivateHost?: string;
  credentialsPath?: string;
  fetch?: typeof fetch;
  now?: () => number;
}
interface Session { csrf: string; expires: number; account?: string; bearer?: boolean }
const KNOWN_CHANNELS = new Set(["telegram", "slack", "discord", "whatsapp"]);
const MAX_PANEL_SESSIONS = 32;

const digest = (value: string) => createHash("sha256").update(value).digest();
const equal = (a: string, b: string) => timingSafeEqual(digest(a), digest(b));

export class ControlPanel {
  readonly server: Server;
  private readonly sessions = new Map<string, Session>();
  private readonly oauthJobs = new Map<string, { provider: string; status: string; expires: number; owner: string }>();
  private providersCache: { at: number; providers: Set<string> } | undefined;
  private readonly now: () => number;
  constructor(private readonly options: PanelOptions) {
    if (options.token.length < 16) throw new Error("Token do painel precisa de ao menos 16 caracteres");
    this.now = options.now ?? Date.now;
    this.server = createServer((request, response) => {
      void this.handle(request, response).catch(() => {
        // Nunca vazar message interna (paths, SQL, segredos) ao cliente.
        if (!response.headersSent) this.json(response, 500, { error: "erro interno" });
        else response.end();
      });
    });
  }

  listen(host: string, port: number): Promise<{ host: string; port: number }> {
    return new Promise((resolveListen, reject) => {
      this.server.once("error", reject);
      this.server.listen(port, host, () => {
        const address = this.server.address();
        if (!address || typeof address === "string") return reject(new Error("endereço inválido"));
        resolveListen({ host: address.address, port: address.port });
      });
    });
  }
  close(): Promise<void> {
    return new Promise((resolveClose) => this.server.close(() => resolveClose()));
  }

  private headers(response: ServerResponse, type: string): void {
    response.setHeader("Content-Type", type);
    response.setHeader("Cache-Control", "no-store");
    response.setHeader("X-Content-Type-Options", "nosniff");
    response.setHeader("X-Frame-Options", "DENY");
    response.setHeader("Referrer-Policy", "no-referrer");
    response.setHeader("Content-Security-Policy",
      "default-src 'self'; img-src 'self' data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
  }
  private json(response: ServerResponse, status: number, value: unknown): void {
    this.headers(response, "application/json; charset=utf-8");
    response.writeHead(status).end(JSON.stringify(value));
  }
  private async body(request: IncomingMessage): Promise<unknown> {
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of request) {
      const buffer = Buffer.from(chunk as Buffer);
      size += buffer.length;
      if (size > 256_000) throw new Error("corpo grande demais");
      chunks.push(buffer);
    }
    if (!chunks.length) return {};
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  }
  private sessionId(request: IncomingMessage): string | undefined {
    const cookie = request.headers.cookie ?? "";
    return /(?:^|;\s*)vectora_panel=([A-Za-z0-9_-]+)/.exec(cookie)?.[1];
  }
  private session(request: IncomingMessage): Session | undefined {
    const id = this.sessionId(request);
    if (!id) return undefined;
    const session = this.sessions.get(id);
    if (!session || session.expires <= this.now()) {
      if (id) this.sessions.delete(id);
      return undefined;
    }
    return session;
  }
  private authorized(request: IncomingMessage): Session | undefined {
    const bearer = /^Bearer\s+(.+)$/.exec(request.headers.authorization ?? "")?.[1];
    if (bearer && equal(bearer, this.options.token))
      return { csrf: "", expires: this.now() + 1000, bearer: true };
    return this.session(request);
  }
  private csrfOk(request: IncomingMessage, session: Session): boolean {
    // CSRF só é dispensado com Bearer válido (sessão bearer), nunca pela
    // mera presença de um header Authorization qualquer ao lado do cookie.
    if (session.bearer) return true;
    const csrf = request.headers["x-vectora-csrf"];
    return typeof csrf === "string" && equal(csrf, session.csrf);
  }

  private status(): unknown {
    const db = this.options.store.db;
    const count = (sql: string): number => {
      try { return Number(db.prepare(sql).get()?.n ?? 0); } catch { return 0; }
    };
    const turns = db.prepare(
      "SELECT status,count(*) AS n FROM host_turns GROUP BY status ORDER BY status",
    ).all() as { status: string; n: number }[];
    const identities = this.options.store.listIdentities();
    const channels = [...new Set(identities.map((identity) => identity.channel))]
      .filter((channel) => KNOWN_CHANNELS.has(channel)).sort()
      .map((channel) => ({
        channel,
        sessions: identities.filter((identity) => identity.channel === channel).length,
        inbox: count(`SELECT count(*) AS n FROM ${channel}_inbox`),
        pendingApprovals: count(
          `SELECT count(*) AS n FROM ${channel}_approvals WHERE used_at IS NULL AND expires_at>${this.now()}`,
        ),
      }));
    return {
      version: VERSION,
      health: readPanelHealth(this.options.store, this.now()),
      mode: this.options.servicesUrl ? "services-configured" : "self-hosted",
      sessions: identities.length,
      turns: Object.fromEntries(turns.map((row) => [row.status, Number(row.n)])),
      queuedReviews: count(
        "SELECT count(*) AS n FROM vectora_bot_review_jobs WHERE state IN ('pending','running')"),
      undelivered: count("SELECT count(*) AS n FROM host_outbox WHERE delivered=0"),
      usage: (() => {
        try {
          return this.options.store.usageTotals(this.now() - 86_400_000);
        } catch { return { inputTokens: 0, outputTokens: 0, totalTokens: 0, calls: 0 }; }
      })(),
      channels,
      chat: false,
    };
  }

  private asset(response: ServerResponse, name: string): boolean {
    if (!["logo.png", "logo.svg", "banner.svg", "favicon.ico", "social-preview.png"].includes(name)) return false;
    const roots = [
      resolve(dirname(fileURLToPath(import.meta.url)), "../assets"),
      resolve(process.cwd(), "assets"),
    ];
    const path = roots.map((root) => join(root, name)).find((candidate) => existsSync(candidate));
    if (!path) return false;
    const types: Record<string, string> = {
      ".png": "image/png", ".svg": "image/svg+xml", ".ico": "image/x-icon",
    };
    this.headers(response, types[name.slice(name.lastIndexOf("."))] ?? "application/octet-stream");
    response.writeHead(200).end(readFileSync(path));
    return true;
  }


  private vault(): CredentialVault {
    return new CredentialVault(this.options.credentialsPath ??
      join(dirname(resolve(this.options.configPath)), "vectora-bot-credentials.json"));
  }
  private services(): ServicesClient {
    return new ServicesClient(
      this.options.servicesUrl ?? "https://services.vectora.company", this.options.fetch);
  }
  private accountStatus(): unknown {
    const account = this.vault().load().account;
    if (account) return { connected: true, email: account.email,
      tier: account.tier ?? null, status: account.status ?? null, source: "panel" };
    if (process.env.VECTORA_TOKEN?.trim())
      return { connected: true, email: null, tier: null, status: null, source: "environment" };
    return { connected: false, email: null, tier: null, status: null, source: null };
  }
  private async integrationsStatus(): Promise<unknown> {
    const vault = this.vault().load();
    if (!this.providersCache || this.now() - this.providersCache.at > 60_000)
      this.providersCache = { at: this.now(), providers: await this.services().brokerProviders() };
    const providers = this.providersCache.providers;
    return { integrations: INTEGRATIONS.map((def) => {
      const oauthVar = oauthTokenVariable(def);
      const oauth = vault.credentials[oauthVar];
      const manual = vault.credentials[def.envVar];
      const envConnected = Boolean(process.env[def.envVar]?.trim() || process.env[oauthVar]?.trim());
      return { id: def.id, name: def.name, kind: def.kind, description: def.description,
        docsUrl: def.docsUrl, parent: def.parent ?? null,
        connected: Boolean((oauth && (!oauth.expiresAt || oauth.expiresAt > this.now())) || manual || envConnected),
        credentialExpired: Boolean(oauth?.expiresAt && oauth.expiresAt <= this.now()),
        oauthConnected: oauth?.source === "oauth",
        oauthConfigured: providers.has(def.parent ?? def.id) };
    }) };
  }
  private pollOAuth(provider: string, state: string, verifier: string, owner: string): void {
    const job = { provider, owner, status: "pending", expires: this.now() + 300_000 };
    this.oauthJobs.set(state, job);
    void (async () => {
      while (this.now() < job.expires && job.status === "pending") {
        try {
          const result = await this.services().brokerResult(provider, state, verifier);
          if (job.status !== "pending") return;
          if (![...this.sessions.values()].some(s => s.csrf === owner && s.expires > this.now()) && owner !== "bearer") {
            job.status = "cancelled"; return;
          }
          if (result) {
            const def = integrationById.get(provider)!;
            this.vault().update((vault) => {
              vault.credentials[oauthTokenVariable(def)] = {
                value: result.token, source: "oauth",
                ...(result.refreshToken ? { refreshToken: result.refreshToken } : {}),
                ...(result.expiresIn ? { expiresAt: this.now() + result.expiresIn * 1000 } : {}),
              };
            });
            job.status = "connected"; return;
          }
        } catch { job.status = "error"; return; }
        await new Promise((resolveWait) => setTimeout(resolveWait, 2000));
      }
      if (job.status === "pending") job.status = "expired";
    })();
  }
  private async handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const url = new URL(request.url ?? "/", "http://panel.local");
    if (request.method === "GET" && url.pathname.startsWith("/assets/")) {
      if (this.asset(response, url.pathname.slice("/assets/".length))) return;
      return this.json(response, 404, { error: "asset não encontrado" });
    }
    if (request.method === "GET" && url.pathname === "/healthz") {
      return this.json(response, 200, { ok: true, version: VERSION, chat: false });
    }
    if (request.method === "GET" && url.pathname === "/") {
      const selected = url.searchParams.get("lang");
      const cookie = /(?:^|;\s*)PARAGLIDE_LOCALE=([a-zA-Z-]+)/.exec(request.headers.cookie ?? "")?.[1];
      const locale = panelLocale(selected ?? cookie ?? request.headers["accept-language"]?.split(",")[0]?.split(";")[0]);
      if (selected) response.setHeader("Set-Cookie", `PARAGLIDE_LOCALE=${locale}; Path=/; SameSite=Strict; Max-Age=31536000`);
      this.headers(response, "text/html; charset=utf-8");
      response.writeHead(200).end(renderPanel(locale)); return;
    }
    if (request.method === "GET" && url.pathname === "/api/session") {
      // A sessão automática só existe no listener de loopback. Rejeita
      // origens externas e Host arbitrário para impedir DNS rebinding.
      const address = this.server.address();
      if (!address || typeof address === "string" ||
          !["127.0.0.1", "::1", this.options.trustedPrivateHost].includes(address.address))
        return this.json(response, 401, { error: "sessão local indisponível" });
      const hosts = [`127.0.0.1:${address.port}`, `localhost:${address.port}`, `[::1]:${address.port}`];
      if (this.options.trustedPrivateHost === address.address)
        hosts.push(`${address.address}:${address.port}`);
      const host = request.headers.host ?? "";
      const site = request.headers["sec-fetch-site"];
      const origin = request.headers.origin;
      if (!hosts.includes(host) || (site && !["same-origin", "none"].includes(String(site))) ||
          (origin && origin !== `http://${host}`))
        return this.json(response, 403, { error: "origem inválida" });
      const existing = this.session(request);
      if (existing) return this.json(response, 200, { csrf: existing.csrf });
      for (const [id, entry] of this.sessions)
        if (entry.expires <= this.now()) this.sessions.delete(id);
      while (this.sessions.size >= MAX_PANEL_SESSIONS) {
        const oldest = this.sessions.keys().next().value;
        if (oldest === undefined) break;
        this.sessions.delete(oldest);
      }
      const id = randomBytes(32).toString("base64url");
      const csrf = randomBytes(32).toString("base64url");
      this.sessions.set(id, { csrf, expires: this.now() + 8 * 60 * 60_000 });
      response.setHeader("Set-Cookie",
        `vectora_panel=${id}; Path=/; HttpOnly; SameSite=Strict; Max-Age=28800`);
      return this.json(response, 200, { csrf });
    }
    const session = this.authorized(request);
    if (!session) return this.json(response, 401, { error: "não autorizado" });
    if (request.method === "POST" && url.pathname === "/api/logout") {
      if (!this.csrfOk(request, session)) return this.json(response, 403, { error: "CSRF inválido" });
      const id = this.sessionId(request);
      if (id) this.sessions.delete(id);
      response.setHeader("Set-Cookie",
        "vectora_panel=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0");
      return this.json(response, 200, { ok: true });
    }
    if (request.method === "GET" && url.pathname === "/api/status") {
      return this.json(response, 200, this.status());
    }
    if (request.method === "GET" && url.pathname === "/api/config") {
      const config = loadBotConfig(this.options.configPath);
      return this.json(response, 200, { config, revisions: revisions(config) });
    }
    if (request.method === "PATCH" && url.pathname === "/api/config") {
      if (!this.csrfOk(request, session)) return this.json(response, 403, { error: "CSRF inválido" });
      try {
        const config = applyConfigPatch(this.options.configPath, await this.body(request) as ConfigPatch);
        return this.json(response, 200, { config, revisions: revisions(config) });
      } catch (error) {
        if (error instanceof ConfigConflict) return this.json(response, 409, {
          error: "config_conflict", config: error.current, revisions: revisions(error.current),
          conflicts: error.conflicts,
        });
        return this.json(response, 422, { error: "config_invalid" });
      }
    }

    if (request.method === "GET" && url.pathname === "/api/storage") {
      const file = (path: string) => {
        try { const st = statSync(path); return { path, bytes: st.size }; }
        catch { return { path, bytes: 0 }; }
      };
      const credentialsPath = this.options.credentialsPath ??
        join(dirname(resolve(this.options.configPath)), "vectora-bot-credentials.json");
      return this.json(response, 200, {
        database: file(resolve(this.options.store.path)),
        config: file(resolve(this.options.configPath)),
        credentials: file(resolve(credentialsPath)),
        ...this.options.store.storageStats(),
        backup: "cli",
      });
    }
    if (request.method === "GET" && url.pathname === "/api/memories") {
      return this.json(response, 200, {
        memories: this.options.store.listAllNotes(url.searchParams.get("q") ?? ""),
      });
    }
    if (request.method === "DELETE" && url.pathname === "/api/memories") {
      if (!this.csrfOk(request, session)) return this.json(response, 403, { error: "CSRF inválido" });
      const body = await this.body(request) as { session?: unknown; callId?: unknown; all?: unknown };
      if (body.all === true)
        return this.json(response, 200, { deleted: this.options.store.clearNotes() });
      if (typeof body.session !== "string" || typeof body.callId !== "string")
        return this.json(response, 422, { error: "memória inválida" });
      return this.json(response, 200,
        { deleted: this.options.store.deleteNote(body.session, body.callId) ? 1 : 0 });
    }
    if (request.method === "GET" && url.pathname === "/api/account")
      return this.json(response, 200, this.accountStatus());
    if (request.method === "POST" && url.pathname === "/api/account/login") {
      if (!this.csrfOk(request, session)) return this.json(response, 403, { error: "CSRF inválido" });
      const body = await this.body(request) as { email?: unknown; password?: unknown };
      const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
      const password = typeof body.password === "string" ? body.password : "";
      if (!/^[^@\s]+@[^@\s]+$/.test(email) || !password)
        return this.json(response, 422, { error: "credenciais incompletas" });
      try {
        const login = await this.services().accountLogin(email, password);
        this.vault().update((vault) => { vault.account = { email, token: login.token,
          ...(login.tier ? { tier: login.tier } : {}),
          ...(login.status ? { status: login.status } : {}) }; });
        return this.json(response, 200, this.accountStatus());
      } catch (error) {
        if (error instanceof ServicesError)
          return this.json(response, error.status, { error: error.message });
        throw error;
      }
    }
    if (request.method === "POST" && url.pathname === "/api/account/logout") {
      if (!this.csrfOk(request, session)) return this.json(response, 403, { error: "CSRF inválido" });
      this.vault().update((vault) => { delete vault.account; });
      return this.json(response, 200, this.accountStatus());
    }
    if (request.method === "GET" && url.pathname === "/api/integrations")
      return this.json(response, 200, await this.integrationsStatus());
    const integrationMatch = /^\/api\/integrations\/([a-z0-9-]+)(?:\/(key|oauth\/start|oauth\/status\/([A-Za-z0-9_-]+)|oauth\/cancel\/([A-Za-z0-9_-]+)))?$/
      .exec(url.pathname);
    if (integrationMatch) {
      const def = integrationById.get(integrationMatch[1]!);
      if (!def) return this.json(response, 404, { error: "integração não encontrada" });
      const action = integrationMatch[2];
      if (request.method === "POST" && action === "key") {
        if (!this.csrfOk(request, session)) return this.json(response, 403, { error: "CSRF inválido" });
        const body = await this.body(request) as { value?: unknown };
        const value = typeof body.value === "string" ? body.value.trim() : "";
        if (!value || value.length > 8192)
          return this.json(response, 422, { error: "chave inválida" });
        this.vault().update((vault) => {
          vault.credentials[def.envVar] = { value, source: "manual" };
        });
        return this.json(response, 200, await this.integrationsStatus());
      }
      if (request.method === "DELETE" && !action) {
        if (!this.csrfOk(request, session)) return this.json(response, 403, { error: "CSRF inválido" });
        this.vault().update((vault) => {
          delete vault.credentials[def.envVar];
          delete vault.credentials[oauthTokenVariable(def)];
        });
        return this.json(response, 200, await this.integrationsStatus());
      }
      if (request.method === "POST" && action === "oauth/start") {
        if (!this.csrfOk(request, session)) return this.json(response, 403, { error: "CSRF inválido" });
        if (def.kind === "apikey")
          return this.json(response, 422, { error: "integração sem OAuth" });
        try {
          const started = await this.services().brokerStart(def.parent ?? def.id);
          this.pollOAuth(def.parent ?? def.id, started.state, started.verifier, session.bearer ? "bearer" : session.csrf);
          return this.json(response, 200,
            { state: started.state, authorizationUrl: started.authorizationUrl });
        } catch (error) {
          if (error instanceof ServicesError)
            return this.json(response, error.status, { error: error.message });
          throw error;
        }
      }
      if (request.method === "POST" && action?.startsWith("oauth/cancel/")) {
        if (!this.csrfOk(request, session)) return this.json(response, 403, { error: "CSRF inválido" });
        const job = this.oauthJobs.get(integrationMatch[4]!);
        if (!job || job.owner !== (session.bearer ? "bearer" : session.csrf) ||
            job.provider !== (def.parent ?? def.id)) return this.json(response, 404, { error: "fluxo não encontrado" });
        if (job.status === "pending") job.status = "cancelled";
        return this.json(response, 200, { status: job.status });
      }
      if (request.method === "GET" && action?.startsWith("oauth/status/")) {
        const job = this.oauthJobs.get(integrationMatch[3]!);
        if (!job || job.owner !== (session.bearer ? "bearer" : session.csrf) || job.provider !== (def.parent ?? def.id))
          return this.json(response, 404, { error: "conexão OAuth não encontrada" });
        return this.json(response, 200, { status: job.status });
      }
    }
    return this.json(response, 404, { error: "rota não encontrada" });
  }
}
