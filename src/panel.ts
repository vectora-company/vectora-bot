// Painel de controle local: configuração e monitoramento, nunca chat.
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { loadBotConfig, migrateBotConfig, saveBotConfig } from "./bot-config.js";
import type { SessionStore } from "./session-store.js";
import { VERSION } from "./version.js";
import { panelLocale, renderPanel } from "./panel-ui.js";

export interface PanelOptions {
  store: SessionStore;
  configPath: string;
  token: string;
  servicesUrl?: string;
  /** Endereço privado explicitamente autorizado para sessão do painel. */
  trustedPrivateHost?: string;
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
      return this.json(response, 200, loadBotConfig(this.options.configPath));
    }
    if (request.method === "PUT" && url.pathname === "/api/config") {
      if (!this.csrfOk(request, session)) return this.json(response, 403, { error: "CSRF inválido" });
      const config = migrateBotConfig(await this.body(request));
      const saved = saveBotConfig(this.options.configPath, config);
      return this.json(response, 200, { ...saved,
        notice: "Configuração salva. Serve e canais recarregam em até 1 minuto; " +
          "habilitar/desabilitar canal exige reiniciar o comando do canal." });
    }
    return this.json(response, 404, { error: "rota não encontrada" });
  }
}
