// Painel de controle local: configuração e monitoramento, nunca chat.
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { readPanelHealth } from "./panel-health.js";
import {
  loadBotConfig, PROVIDER_PRESET_IDS, type ProviderPresetId,
} from "./bot-config.js";
import { loadPanelEngine, type PanelEngine } from "./engine-loader.js";
import {
  DECISION_KEY_VARIABLE, decisionConfigFromSettings, profileKeyVariable,
  providerKeyVariable, toolRiskRequest,
} from "./decision.js";
import { applyConfigPatch, ConfigConflict, revisions, type ConfigPatch } from "./config-revision.js";
import type { SessionStore } from "./session-store.js";
import { VERSION } from "./version.js";
import { panelLocale, renderPanel } from "./panel-ui.js";
import { m } from "./paraglide/messages.js";
import type { PanelPullRequest } from "./github-app.js";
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
  oauthPath?: string;
  oauthPollMs?: number;
  fetch?: typeof fetch;
  now?: () => number;
  /** Engine injetada (testes); sem ela, carrega o binding sob demanda. */
  engine?: PanelEngine;
  /** Leitura limitada aos repositórios autorizados pela GitHub App. */
  pullRequests?: () => Promise<{
    pullRequests: PanelPullRequest[];
    botLogin: string | null;
    unavailableRepositories: string[];
  }>;
}
interface Session { csrf: string; expires: number; identity: string; account?: string; bearer?: boolean }
interface OAuthJob { provider: string; status: string; expires: number; owner: string; verifier: string }
interface AccountOAuthJob { provider: "github" | "google"; expires: number; owner: string; verifier: string }
const KNOWN_CHANNELS = new Set(["telegram", "slack", "discord", "whatsapp"]);
const MAX_PANEL_SESSIONS = 32;

const digest = (value: string) => createHash("sha256").update(value).digest();
const equal = (a: string, b: string) => timingSafeEqual(digest(a), digest(b));

export class ControlPanel {
  readonly server: Server;
  private readonly sessions = new Map<string, Session>();
  private readonly oauthJobs = new Map<string, OAuthJob>();
  private readonly accountOAuthJobs = new Map<string, AccountOAuthJob>();
  private closed = false;
  private readonly operatorIdentity: string;
  private providersCache: { at: number; providers: Set<string> } | undefined;
  private enginePromise: Promise<PanelEngine> | undefined;
  private readonly now: () => number;
  constructor(private readonly options: PanelOptions) {
    if (options.token.length < 16) throw new Error("Token do painel precisa de ao menos 16 caracteres");
    this.now = options.now ?? Date.now;
    this.operatorIdentity = this.loadOperatorIdentity();
    this.loadOAuthJobs();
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
    this.closed = true;
    return new Promise((resolveClose) => this.server.close(() => resolveClose()));
  }

  private headers(response: ServerResponse, type: string): void {
    response.setHeader("Content-Type", type);
    response.setHeader("Cache-Control", "no-store");
    response.setHeader("X-Content-Type-Options", "nosniff");
    response.setHeader("X-Frame-Options", "DENY");
    response.setHeader("Referrer-Policy", "no-referrer");
    response.setHeader("Content-Security-Policy",
      "default-src 'self'; img-src 'self' data: https:; style-src 'self' 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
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
      return { csrf: "", expires: this.now() + 1000, bearer: true,
        identity: "bearer:" + createHash("sha256").update(bearer).digest("hex") };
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
    if (!["logo.png", "logo.svg", "symbol.svg", "bot-mark-muted.svg", "banner.svg", "banner.png", "favicon-16x16.png", "favicon-32x32.png", "apple-touch-icon.png", "favicon.ico", "social-preview.png", "vectora-ui.css",
      "JetBrainsMono-Regular.woff2", "JetBrainsMono-Italic.woff2",
      "JetBrainsMono-Bold.woff2", "JetBrainsMono-BoldItalic.woff2"].includes(name)) return false;
    const roots = [
      resolve(dirname(fileURLToPath(import.meta.url)), "../assets"),
      resolve(process.cwd(), "assets"),
    ];
    const path = roots.map((root) => join(root, name)).find((candidate) => existsSync(candidate));
    if (!path) return false;
    const types: Record<string, string> = {
      ".png": "image/png", ".svg": "image/svg+xml", ".ico": "image/x-icon", ".css": "text/css; charset=utf-8", ".woff2": "font/woff2",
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
  private accountConnected(): boolean {
    return Boolean(this.vault().load().account || process.env.VECTORA_TOKEN?.trim());
  }
  private accountStatus(): unknown {
    const account = this.vault().load().account;
    if (account) return { connected: true, email: account.email ?? null,
      name: account.name ?? null, avatarUrl: account.avatarUrl ?? null,
      provider: account.provider ?? null,
      tier: account.tier ?? null, status: account.status ?? null, source: "panel" };
    if (process.env.VECTORA_TOKEN?.trim())
      return { connected: true, email: null, name: null, avatarUrl: null,
        provider: null, tier: null, status: null, source: "environment" };
    return { connected: false, email: null, name: null, avatarUrl: null,
      provider: null, tier: null, status: null, source: null };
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
  /** Engine sob demanda: só carrega quando detecção/decisão é pedida. */
  private panelEngine(): Promise<PanelEngine> {
    if (this.options.engine) return Promise.resolve(this.options.engine);
    this.enginePromise ??= loadPanelEngine();
    return this.enginePromise;
  }
  private storedKey(variable: string): string | undefined {
    const fromVault = this.vault().load().credentials[variable];
    if (fromVault && (!fromVault.expiresAt || fromVault.expiresAt > this.now()))
      return fromVault.value;
    return process.env[variable]?.trim() || undefined;
  }
  private providerKeysStatus(): unknown {
    const config = loadBotConfig(this.options.configPath);
    return {
      presets: Object.fromEntries(PROVIDER_PRESET_IDS.map((id) => [
        id, Boolean(this.storedKey(providerKeyVariable(id)))])),
      profiles: Object.fromEntries(config.provider.profiles.map((profile) => [
        profile.name, Boolean(this.storedKey(profileKeyVariable(profile.name)))])),
      decision: Boolean(this.storedKey(DECISION_KEY_VARIABLE)),
    };
  }
  private validEndpoint(value: unknown): string | null {
    if (typeof value !== "string" || value.length > 2048) return null;
    try {
      const url = new URL(value);
      if (!["http:", "https:"].includes(url.protocol) || url.username || url.password)
        return null;
      return value.replace(/\/+$/, "");
    } catch { return null; }
  }
  private async fetchJson(url: string, apiKey?: string): Promise<unknown> {
    const fetcher = this.options.fetch ?? fetch;
    const response = await fetcher(url, {
      headers: apiKey ? { Authorization: `Bearer ${apiKey}` } : {},
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) throw new Error(`endpoint respondeu ${response.status}`);
    return response.json();
  }
  /** Detecta modelos do preset: llama via Engine, Ollama via /api/tags,
   * demais via GET /v1/models do endpoint OpenAI-compatible. */
  private async detectModels(id: ProviderPresetId, endpoint: string): Promise<string[]> {
    const apiKey = this.storedKey(providerKeyVariable(id));
    if (id === "llamacpp") {
      const engine = await this.panelEngine();
      const base = endpoint.replace(/\/v1$/, "");
      const list = await engine.llamaServerModels({
        base_url: base, ...(apiKey ? { api_key: apiKey } : {}) });
      return list.data.map((model) => model.id);
    }
    if (id === "ollama") {
      const data = await this.fetchJson(`${endpoint.replace(/\/api$/, "")}/api/tags`, apiKey) as
        { models?: { name?: unknown; model?: unknown }[] };
      return (data.models ?? []).map((model) =>
        String(model.name ?? model.model ?? "")).filter(Boolean);
    }
    const data = await this.fetchJson(`${endpoint}/models`, apiKey) as
      { data?: { id?: unknown }[] };
    return (data.data ?? []).map((model) => String(model.id ?? "")).filter(Boolean);
  }
  private async providerHealth(id: ProviderPresetId, endpoint: string): Promise<unknown> {
    const apiKey = this.storedKey(providerKeyVariable(id));
    if (id === "llamacpp") {
      const engine = await this.panelEngine();
      return engine.llamaServerHealth({
        base_url: endpoint.replace(/\/v1$/, ""),
        ...(apiKey ? { api_key: apiKey } : {}) });
    }
    if (id === "ollama")
      return this.fetchJson(`${endpoint.replace(/\/api$/, "")}/api/version`, apiKey);
    const models = await this.detectModels(id, endpoint);
    return { status: "ok", models: models.length };
  }
  private identityFile(): string {
    return join(dirname(resolve(this.options.credentialsPath ??
      join(dirname(resolve(this.options.configPath)), "vectora-bot-credentials.json"))),
      "vectora-bot-panel-identity.json");
  }
  /** Identidade local estável do operador, persistida com 0600: sobrevive a
   * reinício sem expor token nem CSRF. Conta conectada entra no vínculo. */
  private loadOperatorIdentity(): string {
    const path = this.identityFile();
    try {
      const parsed = JSON.parse(readFileSync(path, "utf8")) as { identity?: unknown };
      if (typeof parsed.identity === "string" && parsed.identity.length >= 32) return parsed.identity;
    } catch { /* primeiro uso */ }
    const identity = "operator:" + randomBytes(32).toString("base64url");
    try {
      mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
      writeFileSync(path, JSON.stringify({ identity }), { mode: 0o600 });
    } catch { /* identidade só nesta execução */ }
    return identity;
  }
  private sessionIdentity(account?: string): string {
    return account
      ? this.operatorIdentity + ":account:" + createHash("sha256").update(account).digest("hex")
      : this.operatorIdentity;
  }
  private oauthFile(): string {
    return this.options.oauthPath ?? join(dirname(resolve(
      this.options.credentialsPath ?? join(dirname(resolve(this.options.configPath)),
        "vectora-bot-credentials.json"))), "vectora-bot-oauth.json");
  }
  private persistOAuthJobs(): void {
    const path = this.oauthFile();
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    const temporary = path + ".tmp-" + randomBytes(6).toString("hex");
    try {
      writeFileSync(temporary, JSON.stringify(Object.fromEntries(this.oauthJobs)), { mode: 0o600, flag: "wx" });
      renameSync(temporary, path);
    } finally { rmSync(temporary, { force: true }); }
  }
  private loadOAuthJobs(): void {
    try {
      const parsed = JSON.parse(readFileSync(this.oauthFile(), "utf8")) as Record<string, OAuthJob>;
      for (const [state, job] of Object.entries(parsed)) {
        if (!job || typeof job.provider !== "string" || typeof job.owner !== "string" ||
            typeof job.verifier !== "string" || typeof job.expires !== "number") continue;
        if (job.status === "pending" && job.expires <= this.now()) job.status = "expired";
        this.oauthJobs.set(state, job);
      }
    } catch { /* primeiro uso ou arquivo ilegível: nenhum fluxo recuperável */ }
    for (const [state, job] of this.oauthJobs)
      if (job.status === "pending") this.pollOAuth(state, job);
  }
  private setOAuthStatus(job: OAuthJob, status: string): void {
    job.status = status;
    try { this.persistOAuthJobs(); } catch { /* estado em memória continua válido */ }
  }
  private pollOAuth(state: string, job: OAuthJob): void {
    void (async () => {
      while (!this.closed && this.now() < job.expires && job.status === "pending") {
        try {
          const result = await this.services().brokerResult(job.provider, state, job.verifier);
          if (job.status !== "pending" || this.closed) return;
          const ownerAlive = job.owner.startsWith("bearer:") ||
            [...this.sessions.values()].some(s => s.identity === job.owner && s.expires > this.now());
          // Após reinício não há sessão em memória: o vínculo é a identidade
          // persistida, validada de novo quando o dono consulta o status.
          if (!ownerAlive && this.sessions.size > 0) { this.setOAuthStatus(job, "cancelled"); return; }
          if (result) {
            const def = integrationById.get(job.provider)!;
            this.vault().update((vault) => {
              vault.credentials[oauthTokenVariable(def)] = {
                value: result.token, source: "oauth",
                ...(result.refreshToken ? { refreshToken: result.refreshToken } : {}),
                ...(result.expiresIn ? { expiresAt: this.now() + result.expiresIn * 1000 } : {}),
              };
            });
            this.setOAuthStatus(job, "connected"); return;
          }
        } catch { if (!this.closed) this.setOAuthStatus(job, "error"); return; }
        await new Promise((resolveWait) => setTimeout(resolveWait, this.options.oauthPollMs ?? 2000));
      }
      if (job.status === "pending" && !this.closed) this.setOAuthStatus(job, "expired");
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
    if (request.method === "GET" && url.pathname === "/auth/callback") {
      const locale = panelLocale(request.headers["accept-language"]?.split(",")[0]?.split(";")[0]);
      const title = m.oauth_callback_title({}, { locale });
      const desc = m.oauth_callback_desc({}, { locale });
      const back = m.oauth_back_to_panel({}, { locale });
      this.headers(response, "text/html; charset=utf-8");
      response.writeHead(200).end(`<!doctype html><html lang="${locale}"><head>` +
        `<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">` +
        `<title>${title}</title></head><body><main><h1>${title}</h1><p>${desc}</p>` +
        `<p><a href="/">${back}</a></p></main>` +
        `<script>try{window.close()}catch(e){}</script></body></html>`);
      return;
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
      if (existing) return this.json(response, 200, { csrf: existing.csrf, identity: existing.identity });
      for (const [id, entry] of this.sessions)
        if (entry.expires <= this.now()) this.sessions.delete(id);
      while (this.sessions.size >= MAX_PANEL_SESSIONS) {
        const oldest = this.sessions.keys().next().value;
        if (oldest === undefined) break;
        this.sessions.delete(oldest);
      }
      const id = randomBytes(32).toString("base64url");
      const csrf = randomBytes(32).toString("base64url");
      const account = this.vault().load().account?.email;
      const identity = this.sessionIdentity(account);
      this.sessions.set(id, { csrf, identity, ...(account ? { account } : {}), expires: this.now() + 8 * 60 * 60_000 });
      response.setHeader("Set-Cookie",
        `vectora_panel=${id}; Path=/; HttpOnly; SameSite=Strict; Max-Age=28800`);
      return this.json(response, 200, { csrf, identity });
    }
    const session = this.authorized(request);
    if (!session) return this.json(response, 401, { error: "não autorizado" });
    // Conta Vectora é obrigatória: sem login não há painel nem API, só o
    // Wizard (status da conta, login email/senha, login por token, logout).
    const accountRoute = url.pathname === "/api/account" ||
      url.pathname === "/api/account/login" || url.pathname === "/api/account/token" ||
      url.pathname === "/api/account/logout" ||
      url.pathname === "/api/account/oauth/providers" ||
      /^\/api\/account\/oauth\/(github|google)\/(start|result\/[A-Za-z0-9_-]+|cancel\/[A-Za-z0-9_-]+)$/
        .test(url.pathname) ||
      url.pathname === "/api/logout";
    if (!accountRoute && !this.accountConnected())
      return this.json(response, 401, { error: "account_required" });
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
    if (request.method === "GET" && url.pathname === "/api/triage/pull-requests") {
      if (!this.options.pullRequests)
        return this.json(response, 200, { configured: false, pullRequests: [], botLogin: null, unavailableRepositories: [] });
      try {
        return this.json(response, 200, { configured: true, ...await this.options.pullRequests() });
      } catch {
        return this.json(response, 502, { error: "pull_requests_unavailable" });
      }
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
        this.vault().update((vault) => { vault.account = {
          email: login.email ?? email, token: login.token,
          ...(login.name ? { name: login.name } : {}),
          ...(login.avatarUrl ? { avatarUrl: login.avatarUrl } : {}),
          ...(login.tier ? { tier: login.tier } : {}),
          ...(login.status ? { status: login.status } : {}) }; });
        session.account = email;
        session.identity = this.sessionIdentity(email);
        return this.json(response, 200, { ...(this.accountStatus() as object),
          csrf: session.csrf, identity: session.identity });
      } catch (error) {
        if (error instanceof ServicesError)
          return this.json(response, error.status, { error: error.message });
        throw error;
      }
    }
    if (request.method === "POST" && url.pathname === "/api/account/token") {
      if (!this.csrfOk(request, session)) return this.json(response, 403, { error: "CSRF inválido" });
      const body = await this.body(request) as { token?: unknown };
      const token = typeof body.token === "string" ? body.token.trim() : "";
      if (!token) return this.json(response, 422, { error: "token incompleto" });
      try {
        const license = await this.services().validateToken(token);
        this.vault().update((vault) => { vault.account = { token,
          ...(license.email ? { email: license.email } : {}),
          ...(license.name ? { name: license.name } : {}),
          ...(license.avatarUrl ? { avatarUrl: license.avatarUrl } : {}),
          ...(license.tier ? { tier: license.tier } : {}),
          ...(license.status ? { status: license.status } : {}) }; });
        if (license.email) session.account = license.email;
        else delete session.account;
        session.identity = this.sessionIdentity(license.email ?? ("token:" +
          createHash("sha256").update(token).digest("hex")));
        return this.json(response, 200, { ...(this.accountStatus() as object),
          csrf: session.csrf, identity: session.identity });
      } catch (error) {
        if (error instanceof ServicesError)
          return this.json(response, error.status, { error: error.message });
        throw error;
      }
    }
    if (request.method === "POST" && url.pathname === "/api/account/logout") {
      if (!this.csrfOk(request, session)) return this.json(response, 403, { error: "CSRF inválido" });
      this.vault().update((vault) => { delete vault.account; });
      delete session.account;
      session.identity = this.sessionIdentity();
      return this.json(response, 200, { ...(this.accountStatus() as object),
        csrf: session.csrf, identity: session.identity });
    }
    if (request.method === "GET" && url.pathname === "/api/account/oauth/providers")
      return this.json(response, 200,
        { providers: await this.services().authOAuthProviders() });
    const accountOAuthMatch =
      /^\/api\/account\/oauth\/(github|google)\/(start|result\/([A-Za-z0-9_-]+)|cancel\/([A-Za-z0-9_-]+))$/
        .exec(url.pathname);
    if (accountOAuthMatch && request.method === "POST") {
      if (!this.csrfOk(request, session)) return this.json(response, 403, { error: "CSRF inválido" });
      const provider = accountOAuthMatch[1] as "github" | "google";
      const action = accountOAuthMatch[2]!;
      try {
        if (action === "start") {
          for (const [state, job] of this.accountOAuthJobs)
            if (job.expires <= this.now()) this.accountOAuthJobs.delete(state);
          const address = this.server.address();
          const host = request.headers.host ?? "";
          const loopback = address && typeof address !== "string" &&
            (host === `127.0.0.1:${address.port}` || host === `localhost:${address.port}`);
          const started = await this.services().authOAuthStart(provider,
            loopback ? `http://${host}/auth/callback` : undefined);
          this.accountOAuthJobs.set(started.state, { provider,
            expires: this.now() + started.expiresIn * 1000,
            owner: session.identity, verifier: started.verifier });
          return this.json(response, 200, { state: started.state,
            authorizationUrl: started.authorizationUrl, expiresIn: started.expiresIn });
        }
        const state = (accountOAuthMatch[3] ?? accountOAuthMatch[4])!;
        const job = this.accountOAuthJobs.get(state);
        if (!job || job.provider !== provider || job.owner !== session.identity)
          return this.json(response, 404, { error: "invalid_transaction" });
        if (action.startsWith("cancel/")) {
          this.accountOAuthJobs.delete(state);
          return this.json(response, 200, { status: "cancelled" });
        }
        if (job.expires <= this.now()) {
          this.accountOAuthJobs.delete(state);
          return this.json(response, 404, { error: "invalid_transaction" });
        }
        const result = await this.services().authOAuthResult(provider, state, job.verifier);
        if (!result) return this.json(response, 202, { status: "pending" });
        this.accountOAuthJobs.delete(state);
        this.vault().update((vault) => { vault.account = {
          email: result.email, token: result.token,
          sessionToken: result.sessionToken,
          ...(result.sessionExpiresAt
            ? { sessionExpiresAt: result.sessionExpiresAt } : {}),
          ...(result.name ? { name: result.name } : {}),
          ...(result.avatarUrl ? { avatarUrl: result.avatarUrl } : {}),
          provider }; });
        session.account = result.email;
        session.identity = this.sessionIdentity(result.email);
        return this.json(response, 200, { flowStatus: "connected",
          created: result.created, linked: result.linked,
          ...(this.accountStatus() as object),
          csrf: session.csrf, identity: session.identity });
      } catch (error) {
        if (error instanceof ServicesError)
          return this.json(response, error.status,
            { error: error.code ?? error.message });
        throw error;
      }
    }
    if (request.method === "GET" && url.pathname === "/api/providers/keys")
      return this.json(response, 200, this.providerKeysStatus());
    const providerMatch = /^\/api\/providers\/([a-z]+)\/(detect|health|key)$/.exec(url.pathname);
    if (providerMatch) {
      const id = providerMatch[1] as ProviderPresetId;
      if (!PROVIDER_PRESET_IDS.includes(id))
        return this.json(response, 404, { error: "provider não encontrado" });
      if (!this.csrfOk(request, session)) return this.json(response, 403, { error: "CSRF inválido" });
      const body = await this.body(request) as { endpoint?: unknown; value?: unknown };
      if (providerMatch[2] === "key") {
        if (request.method === "POST") {
          const value = typeof body.value === "string" ? body.value.trim() : "";
          if (!value || value.length > 8192)
            return this.json(response, 422, { error: "chave inválida" });
          this.vault().update((vault) => {
            vault.credentials[providerKeyVariable(id)] = { value, source: "manual" };
          });
          return this.json(response, 200, this.providerKeysStatus());
        }
        if (request.method === "DELETE") {
          this.vault().update((vault) => {
            delete vault.credentials[providerKeyVariable(id)]; });
          return this.json(response, 200, this.providerKeysStatus());
        }
      }
      if (request.method === "POST" &&
          (providerMatch[2] === "detect" || providerMatch[2] === "health")) {
        const endpoint = this.validEndpoint(body.endpoint) ??
          loadBotConfig(this.options.configPath).provider.presets[id].endpoint;
        try {
          if (providerMatch[2] === "detect")
            return this.json(response, 200,
              { models: await this.detectModels(id, endpoint) });
          return this.json(response, 200,
            { health: await this.providerHealth(id, endpoint) });
        } catch (error) {
          return this.json(response, 502, { error: "provider_unreachable",
            detail: error instanceof Error ? error.message.slice(0, 300) : "erro" });
        }
      }
      return this.json(response, 404, { error: "rota não encontrada" });
    }
    const profileKeyMatch = /^\/api\/profiles\/([A-Za-z0-9_-]{1,64})\/key$/.exec(url.pathname);
    if (profileKeyMatch && (request.method === "POST" || request.method === "DELETE")) {
      if (!this.csrfOk(request, session)) return this.json(response, 403, { error: "CSRF inválido" });
      const variable = profileKeyVariable(profileKeyMatch[1]!);
      if (request.method === "DELETE") {
        this.vault().update((vault) => { delete vault.credentials[variable]; });
        return this.json(response, 200, this.providerKeysStatus());
      }
      const body = await this.body(request) as { value?: unknown };
      const value = typeof body.value === "string" ? body.value.trim() : "";
      if (!value || value.length > 8192)
        return this.json(response, 422, { error: "chave inválida" });
      this.vault().update((vault) => {
        vault.credentials[variable] = { value, source: "manual" }; });
      return this.json(response, 200, this.providerKeysStatus());
    }
    if (request.method === "POST" && url.pathname === "/api/decision/key") {
      if (!this.csrfOk(request, session)) return this.json(response, 403, { error: "CSRF inválido" });
      const body = await this.body(request) as { value?: unknown };
      const value = typeof body.value === "string" ? body.value.trim() : "";
      if (!value || value.length > 8192)
        return this.json(response, 422, { error: "chave inválida" });
      this.vault().update((vault) => {
        vault.credentials[DECISION_KEY_VARIABLE] = { value, source: "manual" }; });
      return this.json(response, 200, this.providerKeysStatus());
    }
    if (request.method === "DELETE" && url.pathname === "/api/decision/key") {
      if (!this.csrfOk(request, session)) return this.json(response, 403, { error: "CSRF inválido" });
      this.vault().update((vault) => { delete vault.credentials[DECISION_KEY_VARIABLE]; });
      return this.json(response, 200, this.providerKeysStatus());
    }
    if (request.method === "POST" && url.pathname === "/api/decision/test") {
      if (!this.csrfOk(request, session)) return this.json(response, 403, { error: "CSRF inválido" });
      const body = await this.body(request) as {
        provider?: unknown; endpoint?: unknown; model?: unknown; mode?: unknown;
      };
      const saved = loadBotConfig(this.options.configPath).decision;
      const settings = {
        ...saved, enabled: true,
        provider: body.provider === "llama_server" ? "llama_server" as const
          : body.provider === "laya" ? "laya" as const : saved.provider,
        ...(this.validEndpoint(body.endpoint)
          ? { endpoint: this.validEndpoint(body.endpoint)! } : {}),
        ...(typeof body.model === "string" && body.model.trim()
          ? { model: body.model.trim() } : {}),
        mode: body.mode === "advisory" || body.mode === "enforced"
          ? body.mode : saved.mode,
      };
      try {
        const engine = await this.panelEngine();
        const apiKey = this.storedKey(DECISION_KEY_VARIABLE);
        const endpoint = settings.endpoint ??
          (settings.provider === "laya" ? "http://127.0.0.1:8080" : "http://127.0.0.1:18080");
        const health = settings.provider === "laya"
          ? await engine.layaHealth({ base_url: endpoint,
              ...(apiKey ? { api_key: apiKey } : {}) })
          : await engine.llamaServerHealth({
              base_url: endpoint.replace(/\/v1$/, ""),
              ...(apiKey ? { api_key: apiKey } : {}) });
        const evaluation = await engine.decisionEvaluate(
          decisionConfigFromSettings(settings, apiKey), "tool_risk",
          toolRiskRequest(["panel_decision_test"]));
        return this.json(response, 200, { health, evaluation });
      } catch (error) {
        return this.json(response, 502, { error: "decision_unreachable",
          detail: error instanceof Error ? error.message.slice(0, 300) : "erro" });
      }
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
          const job: OAuthJob = { provider: def.parent ?? def.id, status: "pending",
            expires: this.now() + 300_000, owner: session.identity, verifier: started.verifier };
          this.oauthJobs.set(started.state, job);
          this.persistOAuthJobs();
          this.pollOAuth(started.state, job);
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
        if (!job || job.owner !== session.identity ||
            job.provider !== (def.parent ?? def.id)) return this.json(response, 404, { error: "fluxo não encontrado" });
        if (job.status === "pending") this.setOAuthStatus(job, "cancelled");
        return this.json(response, 200, { status: job.status });
      }
      if (request.method === "GET" && action?.startsWith("oauth/status/")) {
        const job = this.oauthJobs.get(integrationMatch[3]!);
        if (!job || job.owner !== session.identity || job.provider !== (def.parent ?? def.id))
          return this.json(response, 404, { error: "conexão OAuth não encontrada" });
        return this.json(response, 200, { status: job.status });
      }
    }
    return this.json(response, 404, { error: "rota não encontrada" });
  }
}
