// Painel de controle local: configuração e monitoramento, nunca chat.
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { loadBotConfig, migrateBotConfig, saveBotConfig } from "./bot-config.js";
import { ServicesIdentity } from "./services-identity.js";
import type { SessionStore } from "./session-store.js";
import { VERSION } from "./version.js";

export interface PanelOptions {
  store: SessionStore;
  configPath: string;
  token: string;
  servicesUrl?: string;
  fetch?: typeof fetch;
  now?: () => number;
}
interface Session { csrf: string; expires: number; account?: string; bearer?: boolean }
const KNOWN_CHANNELS = new Set(["telegram", "slack", "discord", "whatsapp"]);
const MAX_PANEL_SESSIONS = 32;
const LOGIN_WINDOW_MS = 5 * 60_000;
const LOGIN_MAX_FAILURES = 10;

const digest = (value: string) => createHash("sha256").update(value).digest();
const equal = (a: string, b: string) => timingSafeEqual(digest(a), digest(b));

export class ControlPanel {
  readonly server: Server;
  private readonly sessions = new Map<string, Session>();
  private readonly loginFailures = new Map<string, number[]>();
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
      this.headers(response, "text/html; charset=utf-8");
      response.writeHead(200).end(PANEL_HTML); return;
    }
    if (request.method === "POST" && url.pathname === "/api/login") {
      const remote = request.socket.remoteAddress ?? "unknown";
      const failures = (this.loginFailures.get(remote) ?? [])
        .filter((at) => at > this.now() - LOGIN_WINDOW_MS);
      this.loginFailures.set(remote, failures);
      if (failures.length >= LOGIN_MAX_FAILURES)
        return this.json(response, 429, { error: "muitas tentativas; tente mais tarde" });
      const fail = (status: number, error: string) => {
        failures.push(this.now());
        return this.json(response, status, { error });
      };
      const input = await this.body(request) as { token?: string; accountToken?: string };
      // O token local do operador é sempre exigido: uma conta Services
      // válida (inclusive free) nunca substitui a credencial local; ela
      // entra no máximo como segundo fator opcional.
      if (!input.token || !equal(input.token, this.options.token))
        return fail(401, "token inválido");
      let account: string | undefined;
      if (input.accountToken) {
        if (!this.options.servicesUrl) return this.json(response, 400, { error: "Services não configurado" });
        const license = await new ServicesIdentity(this.options.servicesUrl, this.options.fetch)
          .validate(input.accountToken);
        if (!license.valid) return fail(401, "conta inválida");
        account = license.tier ?? "free";
      }
      this.loginFailures.delete(remote);
      for (const [id, existing] of this.sessions)
        if (existing.expires <= this.now()) this.sessions.delete(id);
      while (this.sessions.size >= MAX_PANEL_SESSIONS) {
        const oldest = this.sessions.keys().next().value;
        if (oldest === undefined) break;
        this.sessions.delete(oldest);
      }
      const id = randomBytes(32).toString("base64url");
      const csrf = randomBytes(32).toString("base64url");
      this.sessions.set(id, {
        csrf, expires: this.now() + 8 * 60 * 60_000,
        ...(account ? { account } : {}),
      });
      const secure = request.headers["x-forwarded-proto"] === "https" ? "; Secure" : "";
      response.setHeader("Set-Cookie",
        `vectora_panel=${id}; Path=/; HttpOnly; SameSite=Strict; Max-Age=28800${secure}`);
      return this.json(response, 200, { csrf, mode: account ? "services" : "self-hosted" });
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

const PANEL_HTML = `<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Vectora Bot — painel de controle</title>
<meta name="description" content="Configure e monitore o Vectora Bot self-hosted. Conversas e aprovações ficam nos canais.">
<meta property="og:title" content="Vectora Bot — painel de controle">
<meta property="og:description" content="Agente self-hosted nos seus canais, com o seu modelo.">
<meta property="og:image" content="/assets/social-preview.png">
<link rel="icon" href="/assets/favicon.ico">
<style>
body{font-family:system-ui,sans-serif;margin:0;background:#171020;color:#f5eefc}
main{max-width:920px;margin:auto;padding:28px}img.banner{width:100%;border-radius:18px}
.card{background:#241832;border:1px solid #4b3566;border-radius:16px;padding:20px;margin:18px 0}
label{display:block;margin:12px 0}input,textarea,select{width:100%;box-sizing:border-box;padding:10px;border-radius:8px}
button{background:#8b5cf6;color:white;border:0;border-radius:9px;padding:11px 18px;cursor:pointer}
pre{white-space:pre-wrap}.muted{color:#cbb9df}
</style></head><body><main>
<img class="banner" src="/assets/banner.svg" alt="Vectora Bot — self-hosted agent in your channels">
<section class="card"><h1>Painel de controle</h1>
<p>Configure persona, provider, canais e repositórios e monitore filas e saúde.
<strong>Não há chat aqui:</strong> conversas e aprovações continuam no GitHub, WhatsApp, Slack, Discord e Telegram.</p>
<label>Token local do painel <input id="token" type="password" autocomplete="current-password"></label>
<label>Token da conta Vectora (opcional) <input id="accountToken" type="password"></label>
<button id="login">Entrar</button> <button id="logout">Sair</button><p id="message" class="muted"></p></section>
<section class="card"><h2>Estado</h2><pre id="status">Entre para carregar.</pre></section>
<section class="card"><h2>Configuração versionada</h2>
<p class="muted">Segredos nunca entram neste arquivo; tokens continuam no ambiente do operador.</p>
<label>Nome da persona <input id="personaName"></label>
<label>Instruções da persona <textarea id="personaInstructions" rows="5"></textarea></label>
<label>Base URL do provider <input id="providerBaseUrl" placeholder="https://api.openai.com/v1"></label>
<label>Modelo <input id="providerModel"></label>
<label>Idioma <input id="language"></label>
<label>Modo de repositórios <select id="repositoriesMode">
<option value="all">all — todos os da instalação</option>
<option value="selected">selected — só os listados</option></select></label>
<label>Repositórios, um por linha <textarea id="repositories" rows="6"></textarea></label>
<label>Orçamento de tokens/dia (vazio = sem teto) <input id="tokensPerDay" type="number" min="1"></label>
<label>Orçamento de tokens/dia por usuário <input id="tokensPerDayPerUser" type="number" min="1"></label>
<p class="muted">Perfis de provider, fallback ordenado, embeddings e transcrição vivem neste mesmo
arquivo versionado (provider.profiles/fallback, embeddings, transcription); chaves só do ambiente.</p>
<label>Regras globais <textarea id="rules" rows="6"></textarea></label>
<div id="channels"></div>
<button id="save">Salvar configuração</button></section>
</main><script>
let csrf="", config=null;
const $=id=>document.getElementById(id);
async function api(path,options={}){const r=await fetch(path,{...options,headers:{"Content-Type":"application/json","X-Vectora-CSRF":csrf,...(options.headers||{})}});const data=await r.json();if(!r.ok)throw new Error(data.error||r.status);return data}
$("login").onclick=async()=>{try{const r=await api("/api/login",{method:"POST",body:JSON.stringify({token:$("token").value,accountToken:$("accountToken").value||undefined})});csrf=r.csrf;$("message").textContent="Autenticado em modo "+r.mode;$("status").textContent=JSON.stringify(await api("/api/status"),null,2);config=await api("/api/config");fill()}catch(e){$("message").textContent=e.message}};
function fill(){$("personaName").value=config.persona.name;$("personaInstructions").value=config.persona.instructions;$("providerBaseUrl").value=config.provider.baseUrl||"";$("providerModel").value=config.provider.model||"";$("language").value=config.language;$("repositoriesMode").value=config.repositories.mode;$("repositories").value=config.repositories.names.join("\\n");$("rules").value=config.rules;$("tokensPerDay").value=config.budgets?.tokensPerDay||"";$("tokensPerDayPerUser").value=config.budgets?.tokensPerDayPerUser||"";$("channels").innerHTML=Object.keys(config.channels).map(name=>'<label><input type="checkbox" data-channel="'+name+'" '+(config.channels[name].enabled?"checked":"")+'> '+name+' habilitado</label><label>Usuários permitidos em '+name+', um por linha (vazio = ambiente)<textarea data-allowed="'+name+'" rows="3">'+config.channels[name].allowedUsers.join("\\n")+'</textarea></label>').join("")}
$("logout").onclick=async()=>{try{await api("/api/logout",{method:"POST"});csrf="";$("message").textContent="Sessão encerrada."}catch(e){$("message").textContent=e.message}};
$("save").onclick=async()=>{try{config.persona={name:$("personaName").value,instructions:$("personaInstructions").value};config.provider={...config.provider,baseUrl:$("providerBaseUrl").value||undefined,model:$("providerModel").value||undefined};config.language=$("language").value;config.repositories={mode:$("repositoriesMode").value,names:$("repositories").value.split("\\n").map(x=>x.trim()).filter(Boolean)};config.rules=$("rules").value;config.budgets={tokensPerDay:Number($("tokensPerDay").value)||undefined,tokensPerDayPerUser:Number($("tokensPerDayPerUser").value)||undefined};document.querySelectorAll("[data-channel]").forEach(el=>config.channels[el.dataset.channel].enabled=el.checked);document.querySelectorAll("[data-allowed]").forEach(el=>config.channels[el.dataset.allowed].allowedUsers=el.value.split("\\n").map(x=>x.trim()).filter(Boolean));config=await api("/api/config",{method:"PUT",body:JSON.stringify(config)});$("message").textContent=config.notice||"Configuração salva."}catch(e){$("message").textContent=e.message}};
</script></body></html>`;
