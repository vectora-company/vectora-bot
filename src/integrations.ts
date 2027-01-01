// Catálogo de Integrations espelhado do settings do Vectora desktop
// (backend/api/handlers/oauth.py + services/oauth_products.py). O broker
// OAuth do Services anuncia quais providers estão configurados; nada aqui
// guarda segredo — credenciais vivem no cofre local do operador.
import { createHash, randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { z } from "zod";

export type IntegrationKind = "apikey" | "oauth" | "hybrid";
export interface IntegrationDef {
  id: string;
  name: string;
  envVar: string;
  kind: IntegrationKind;
  description: string;
  docsUrl: string;
  parent?: string;
}

const base: IntegrationDef[] = [
  ["gemini", "Google Gemini", "GOOGLE_API_KEY", "apikey", "Gemini — provider padrão da Vectora", "https://aistudio.google.com/app/apikey"],
  ["openai", "OpenAI", "OPENAI_API_KEY", "apikey", "GPT, o-series e embeddings", "https://platform.openai.com/api-keys"],
  ["anthropic", "Anthropic", "ANTHROPIC_API_KEY", "apikey", "Claude", "https://console.anthropic.com/settings/keys"],
  ["cohere", "Cohere", "COHERE_API_KEY", "apikey", "Command, embeddings e reranker", "https://dashboard.cohere.com/api-keys"],
  ["tavily", "Tavily", "TAVILY_API_KEY", "apikey", "Busca web com contexto para LLMs", "https://app.tavily.com/"],
  ["github", "GitHub", "GITHUB_TOKEN", "hybrid", "Repositórios, PRs e issues (OAuth ou token)", "https://github.com/settings/tokens"],
  ["gitlab", "GitLab", "GITLAB_TOKEN", "oauth", "Repositórios, merge requests e pipelines", "https://docs.gitlab.com/ee/user/profile/personal_access_tokens.html"],
  ["google", "Google", "GOOGLE_ACCESS_TOKEN", "oauth", "Conta Google (base para Drive e Gmail)", "https://developers.google.com/identity"],
  ["slack", "Slack", "SLACK_BOT_TOKEN", "hybrid", "Slack (OAuth ou token do app)", "https://api.slack.com/apps"],
  ["telegram", "Telegram", "TELEGRAM_BOT_TOKEN", "apikey", "Bot próprio via @BotFather", "https://core.telegram.org/bots"],
  ["discord", "Discord", "DISCORD_BOT_TOKEN", "hybrid", "Discord (OAuth ou token da aplicação)", "https://discord.com/developers/docs/intro"],
  ["email-connect", "Email", "EMAIL_IMAP_PASSWORD", "apikey", "Caixa de email IMAP + SMTP", ""],
  ["home-assistant", "Home Assistant", "HOME_ASSISTANT_TOKEN", "apikey", "Controle da casa pelo agente", "https://www.home-assistant.io/docs/authentication/"],
  ["linear", "Linear", "LINEAR_API_KEY", "hybrid", "Issues e projetos do Linear", "https://developers.linear.app/"],
  ["jira", "Jira", "JIRA_API_TOKEN", "hybrid", "Issues e sprints do Jira", "https://developer.atlassian.com/cloud/jira/"],
  ["notion", "Notion", "NOTION_API_KEY", "hybrid", "Páginas e databases do Notion", "https://developers.notion.com/"],
  ["resend", "Resend", "RESEND_API_KEY", "apikey", "Emails transacionais via Resend", "https://resend.com/docs"],
  ["sendgrid", "SendGrid", "SENDGRID_API_KEY", "apikey", "Emails via SendGrid", "https://docs.sendgrid.com/"],
  ["openrouter", "OpenRouter", "OPENROUTER_API_KEY", "apikey", "Centenas de modelos via OpenRouter", "https://openrouter.ai/keys"],
  ["cloudflare", "Cloudflare Workers AI", "CLEF_API_KEY", "apikey", "Workers AI e Decision Models", "https://developers.cloudflare.com/workers-ai/"],
  ["ollama", "Ollama Web Search", "OLLAMA_API_KEY", "apikey", "Web search e serviços do Ollama.com", "https://ollama.com/"],
  ["llamacpp", "llama.cpp Server", "LLAMACPP_API_KEY", "apikey", "Bearer de instâncias protegidas do llama.cpp", "https://github.com/ggml-org/llama.cpp"],
  ["mailgun", "Mailgun", "MAILGUN_API_KEY", "apikey", "Envio e recebimento via Mailgun", "https://documentation.mailgun.com/"],
].map(([id, name, envVar, kind, description, docsUrl]) => ({
  id: id!, name: name!, envVar: envVar!, kind: kind as IntegrationKind,
  description: description!, docsUrl: docsUrl!,
}));

const children: IntegrationDef[] = [
  { id: "google-drive", name: "Google Drive", envVar: "GOOGLE_ACCESS_TOKEN", kind: "oauth", description: "Leitura e busca de arquivos no Drive", docsUrl: "https://developers.google.com/drive", parent: "google" },
  { id: "gmail", name: "Gmail", envVar: "GOOGLE_ACCESS_TOKEN", kind: "oauth", description: "Leitura de emails recebidos", docsUrl: "https://developers.google.com/gmail", parent: "google" },
];

// Produtos OAuth adicionais do broker (mesma lista do desktop).
const oauthProducts: [string, string][] = [
  ["google-calendar", "Google Calendar"], ["google-docs", "Google Docs"],
  ["google-sheets", "Google Sheets"], ["google-slides", "Google Slides"],
  ["google-forms", "Google Forms"], ["google-photos", "Google Photos"],
  ["google-tasks", "Google Tasks"], ["google-contacts", "Google Contacts"],
  ["google-classroom", "Google Classroom"], ["google-analytics", "Google Analytics"],
  ["google-search-console", "Google Search Console"], ["google-ads", "Google Ads"],
  ["youtube", "YouTube"], ["outlook-mail", "Outlook Mail"],
  ["outlook-calendar", "Outlook Calendar"], ["onedrive", "OneDrive"],
  ["sharepoint", "SharePoint"], ["excel", "Microsoft Excel"],
  ["microsoft-todo", "Microsoft To Do"], ["microsoft-teams", "Microsoft Teams"],
  ["microsoft", "Microsoft"], ["confluence", "Confluence"],
  ["bitbucket", "Bitbucket"], ["mailchimp", "Mailchimp"],
  ["hubspot", "HubSpot"], ["zoom", "Zoom"], ["reddit", "Reddit"],
  ["pinterest", "Pinterest"], ["x", "X"], ["twitch", "Twitch"],
  ["tiktok", "TikTok"], ["instagram", "Instagram"], ["threads", "Threads"],
  ["facebook-pages", "Facebook Pages"], ["asana", "Asana"],
  ["spotify", "Spotify"], ["linkedin", "LinkedIn"], ["dropbox", "Dropbox"],
  ["figma", "Figma"], ["clickup", "ClickUp"], ["pipedrive", "Pipedrive"],
  ["airtable", "Airtable"], ["todoist", "Todoist"], ["monday", "Monday.com"],
  ["canva", "Canva"],
];

export const INTEGRATIONS: IntegrationDef[] = [
  ...base, ...children,
  ...oauthProducts.map(([id, name]): IntegrationDef => ({
    id, name, kind: "oauth",
    envVar: `${id.toUpperCase().replaceAll("-", "_")}_ACCESS_TOKEN`,
    description: `Conecte sua conta ${name} por OAuth.`, docsUrl: "",
  })),
];
export const integrationById = new Map(INTEGRATIONS.map((item) => [item.id, item]));

/** Variável onde o token OAuth mora, separada de chave manual/bot. */
export function oauthTokenVariable(def: IntegrationDef): string {
  const special: Record<string, string> = {
    slack: "SLACK_USER_TOKEN", discord: "DISCORD_OAUTH_TOKEN",
    linear: "LINEAR_OAUTH_TOKEN", asana: "ASANA_OAUTH_TOKEN",
    jira: "JIRA_OAUTH_TOKEN", notion: "NOTION_OAUTH_TOKEN",
  };
  return special[def.id] ?? def.envVar;
}

// ---------------------------------------------------------------------------
// Cofre local de credenciais (conta Vectora + integrations). Arquivo 0600,
// escrita atômica, valores nunca devolvidos pela API do painel.
// ---------------------------------------------------------------------------

const credentialSchema = z.strictObject({
  value: z.string().min(1).max(8192),
  source: z.enum(["oauth", "manual"]),
  refreshToken: z.string().max(8192).optional(),
  expiresAt: z.number().optional(),
});
const vaultSchema = z.strictObject({
  version: z.literal(1),
  account: z.strictObject({
    email: z.string().email().optional(),
    name: z.string().min(1).max(200).optional(),
    avatarUrl: z.string().url().max(2048)
      .refine((url) => url.startsWith("https://")).optional(),
    token: z.string().min(1).max(8192),
    sessionToken: z.string().min(1).max(8192).optional(),
    sessionExpiresAt: z.string().max(64).optional(),
    provider: z.enum(["github", "google"]).optional(),
    tier: z.string().max(64).optional(),
    status: z.string().max(64).optional(),
  }).optional(),
  credentials: z.record(z.string().regex(/^[A-Z][A-Z0-9_]*$/), credentialSchema).default({}),
});
export type Vault = z.infer<typeof vaultSchema>;

export class CredentialVault {
  constructor(readonly path: string) {}
  load(): Vault {
    if (!existsSync(this.path)) return { version: 1, credentials: {} };
    const parsed = vaultSchema.safeParse(JSON.parse(readFileSync(this.path, "utf8")));
    if (!parsed.success) throw new Error("cofre de credenciais inválido");
    return parsed.data;
  }
  save(vault: Vault): void {
    mkdirSync(dirname(this.path), { recursive: true });
    const tmp = `${this.path}.tmp-${process.pid}`;
    writeFileSync(tmp, `${JSON.stringify(vault, null, 2)}\n`, { mode: 0o600 });
    renameSync(tmp, this.path);
    try { chmodSync(this.path, 0o600); } catch { /* Windows */ }
  }
  update(mutator: (vault: Vault) => void): Vault {
    const vault = this.load();
    mutator(vault);
    this.save(vault);
    return vault;
  }
}

// ---------------------------------------------------------------------------
// Cliente do Services: login da conta Vectora e broker OAuth de integrations.
// Contrato existente (services/src/license, services/src/oauth): agent-login
// devolve o VECTORA_TOKEN; o broker usa claimHash/verifier one-shot, então
// o token da integration só é entregue a quem iniciou o fluxo.
// ---------------------------------------------------------------------------

export class ServicesError extends Error {
  constructor(readonly status: number, message: string, readonly code?: string) {
    super(message);
  }
}

const accountUserSchema = z.object({
  email: z.string().email().nullable().optional(),
  full_name: z.string().nullable().optional(),
  name: z.string().nullable().optional(),
  avatar_url: z.string().nullable().optional(),
}).passthrough();
const accountLoginSchema = z.object({
  token: z.string().min(1),
  tier: z.string().nullable().optional(),
  status: z.string().nullable().optional(),
  email: z.string().email().nullable().optional(),
  full_name: z.string().nullable().optional(),
  name: z.string().nullable().optional(),
  avatar_url: z.string().nullable().optional(),
  user: accountUserSchema.nullable().optional(),
});
export type AccountProfile = {
  email?: string; name?: string; avatarUrl?: string;
  tier?: string; status?: string;
};
function profileFrom(data: Omit<z.infer<typeof accountLoginSchema>, "token">): AccountProfile {
  const user = data.user ?? undefined;
  const avatar = user?.avatar_url ?? data.avatar_url ?? undefined;
  return {
    ...((user?.email ?? data.email) ? { email: (user?.email ?? data.email)! } : {}),
    ...((user?.full_name ?? user?.name ?? data.full_name ?? data.name)
      ? { name: (user?.full_name ?? user?.name ?? data.full_name ?? data.name)! } : {}),
    ...(avatar?.startsWith("https://") ? { avatarUrl: avatar } : {}),
    ...(data.tier ? { tier: data.tier } : {}),
    ...(data.status ? { status: data.status } : {}),
  };
}
const brokerStartSchema = z.object({
  state: z.string().min(1),
  authorizationUrl: z.string().url().refine((url) => url.startsWith("https://")),
});
const brokerResultSchema = z.object({
  provider: z.string(),
  accessToken: z.string().min(1).optional(),
  token: z.string().min(1).optional(),
  refreshToken: z.string().nullable().optional(),
  expiresIn: z.number().nullable().optional(),
});

export class ServicesClient {
  constructor(
    private readonly baseUrl: string,
    private readonly fetcher: typeof fetch = fetch,
  ) {}
  private url(path: string): string {
    return `${this.baseUrl.replace(/\/$/, "")}${path}`;
  }
  private async post(path: string, body: unknown): Promise<Response> {
    return this.fetcher(this.url(path), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(15_000),
    });
  }

  /** Login conta Vectora (email+senha) → VECTORA_TOKEN, como no desktop. */
  async accountLogin(email: string, password: string) {
    const response = await this.post("/license/agent-login", { email, password });
    if (response.status === 401) throw new ServicesError(401, "email ou senha incorretos");
    if (response.status === 404) throw new ServicesError(404, "conta sem token de licença");
    if (response.status === 429) throw new ServicesError(429, "muitas tentativas, tente depois");
    if (!response.ok) throw new ServicesError(502, "serviço de conta indisponível");
    const parsed = accountLoginSchema.safeParse(await response.json().catch(() => null));
    if (!parsed.success) throw new ServicesError(502, "resposta inválida do serviço de conta");
    return { token: parsed.data.token, ...profileFrom(parsed.data) };
  }

  /** Login por VECTORA_TOKEN: valida no Services antes de guardar no cofre. */
  async validateToken(token: string) {
    const response = await this.post("/license/validate", { token });
    if (response.status === 401 || response.status === 404)
      throw new ServicesError(401, "token Vectora inválido");
    if (!response.ok) throw new ServicesError(502, "serviço de conta indisponível");
    const parsed = accountLoginSchema.extend({ token: z.string().optional(),
      valid: z.boolean() }).safeParse(await response.json().catch(() => null));
    if (!parsed.success || !parsed.data.valid)
      throw new ServicesError(401, "token Vectora inválido");
    return { valid: true, ...profileFrom(parsed.data) };
  }

  /** Providers de login social configurados no Services; falha = nenhum. */
  async authOAuthProviders(): Promise<string[]> {
    try {
      const response = await this.fetcher(this.url("/auth/oauth/providers"), {
        signal: AbortSignal.timeout(5_000),
      });
      if (!response.ok) return [];
      const data = await response.json() as { providers?: unknown };
      return Array.isArray(data.providers)
        ? data.providers.filter((item): item is string =>
          item === "github" || item === "google")
        : [];
    } catch { return []; }
  }

  private async oauthError(response: Response): Promise<ServicesError> {
    const data = await response.json().catch(() => null) as { error?: unknown } | null;
    const code = typeof data?.error === "string" ? data.error : "login_failed";
    return new ServicesError(response.status, code, code);
  }

  /** Login social SMART (entra ou cadastra): só o hash do verificador sai. */
  async authOAuthStart(provider: string, returnTo?: string) {
    const verifier = randomBytes(48).toString("base64url");
    const claimHash = createHash("sha256").update(verifier).digest("hex");
    const response = await this.post(`/auth/oauth/${encodeURIComponent(provider)}/start`,
      { claimHash, ...(returnTo ? { returnTo } : {}) });
    if (!response.ok) throw await this.oauthError(response);
    const parsed = brokerStartSchema.extend({
      expiresIn: z.number().positive().max(3600).optional(),
    }).safeParse(await response.json().catch(() => null));
    if (!parsed.success) throw new ServicesError(502, "login_failed", "login_failed");
    return { ...parsed.data, expiresIn: parsed.data.expiresIn ?? 300, verifier };
  }

  /** 202 = pendente; 200 resgata uma vez a sessão da conta Vectora. */
  async authOAuthResult(provider: string, state: string, verifier: string) {
    const response = await this.post(
      `/auth/oauth/${encodeURIComponent(provider)}/result/${encodeURIComponent(state)}`,
      { verifier });
    if (response.status === 202) return null;
    if (!response.ok) throw await this.oauthError(response);
    const parsed = z.object({
      provider: z.string(),
      session_token: z.string().min(1),
      expires_at: z.union([z.string(), z.number()]).nullable().optional(),
      vectora_token: z.string().min(1),
      created: z.boolean().optional(),
      linked: z.boolean().optional(),
      user: z.object({
        id: z.union([z.string(), z.number()]).optional(),
        email: z.string().email(),
        full_name: z.string().nullable().optional(),
        avatar_url: z.string().nullable().optional(),
        country: z.string().nullable().optional(),
        language: z.string().nullable().optional(),
        email_verified: z.boolean().optional(),
        role: z.string().nullable().optional(),
      }).passthrough(),
    }).safeParse(await response.json().catch(() => null));
    if (!parsed.success || parsed.data.provider !== provider)
      throw new ServicesError(502, "login_failed", "login_failed");
    const user = parsed.data.user;
    return {
      sessionToken: parsed.data.session_token,
      sessionExpiresAt: parsed.data.expires_at == null
        ? undefined : String(parsed.data.expires_at),
      token: parsed.data.vectora_token,
      created: parsed.data.created ?? false,
      linked: parsed.data.linked ?? false,
      email: user.email,
      ...(user.full_name?.trim() ? { name: user.full_name.trim() } : {}),
      ...(user.avatar_url?.startsWith("https://")
        ? { avatarUrl: user.avatar_url } : {}),
    };
  }

  async brokerProviders(): Promise<Set<string>> {
    try {
      const response = await this.fetcher(this.url("/oauth/integrations/providers"), {
        signal: AbortSignal.timeout(5_000),
      });
      if (!response.ok) return new Set();
      const data = await response.json() as { providers?: unknown };
      return new Set(Array.isArray(data.providers)
        ? data.providers.filter((item): item is string => typeof item === "string")
        : []);
    } catch { return new Set(); }
  }

  async brokerStart(provider: string): Promise<{ state: string; authorizationUrl: string; verifier: string }> {
    const verifier = randomBytes(32).toString("base64url");
    const claimHash = createHash("sha256").update(verifier).digest("hex");
    const response = await this.post(
      `/oauth/integrations/${encodeURIComponent(provider)}/start`, { claimHash });
    if (!response.ok) throw new ServicesError(503, "provedor OAuth indisponível");
    const parsed = brokerStartSchema.safeParse(await response.json().catch(() => null));
    if (!parsed.success) throw new ServicesError(502, "resposta OAuth inválida");
    return { ...parsed.data, verifier };
  }

  /** 202 = pendente; sucesso devolve tokens; outro status = erro. */
  async brokerResult(provider: string, state: string, verifier: string) {
    const response = await this.post(
      `/oauth/integrations/${encodeURIComponent(provider)}/result/${encodeURIComponent(state)}`,
      { verifier });
    if (response.status === 202) return null;
    if (!response.ok) throw new ServicesError(502, "conexão OAuth falhou");
    const parsed = brokerResultSchema.safeParse(await response.json().catch(() => null));
    const token = parsed.success ? (parsed.data.accessToken ?? parsed.data.token) : undefined;
    if (!parsed.success || parsed.data.provider !== provider || !token)
      throw new ServicesError(502, "resposta OAuth inválida");
    return {
      token,
      refreshToken: parsed.data.refreshToken ?? undefined,
      expiresIn: parsed.data.expiresIn ?? undefined,
    };
  }
}

/** Ambiente efetivo: cofre sob o ambiente (env do operador sempre vence),
 * com aliases que os canais/runtime já consomem. Token expirado não entra. */
export function vaultEnvironment(
  env: NodeJS.ProcessEnv, vault: Vault, now = Date.now(),
): NodeJS.ProcessEnv {
  const resolved = { ...env };
  const put = (key: string, value: string | undefined) => {
    if (value && !resolved[key]?.trim()) resolved[key] = value;
  };
  for (const [key, credential] of Object.entries(vault.credentials)) {
    if (credential.expiresAt && credential.expiresAt <= now) continue;
    put(key, credential.value);
  }
  put("VECTORA_TELEGRAM_BOT_TOKEN", resolved.TELEGRAM_BOT_TOKEN);
  put("VECTORA_SLACK_BOT_TOKEN", resolved.SLACK_BOT_TOKEN);
  put("VECTORA_DISCORD_BOT_TOKEN", resolved.DISCORD_BOT_TOKEN);
  put("VECTORA_ENGINE_API_KEY",
    resolved.OPENAI_API_KEY ?? resolved.ANTHROPIC_API_KEY ?? resolved.GOOGLE_API_KEY);
  // Chaves de provider do painel IA (preset/perfil/decisão) moram no cofre
  // com variável própria; aliases das integrações alimentam os presets.
  put("VECTORA_PROVIDER_OPENROUTER_API_KEY", resolved.OPENROUTER_API_KEY);
  put("VECTORA_PROVIDER_LLAMACPP_API_KEY", resolved.LLAMACPP_API_KEY);
  put("VECTORA_PROVIDER_OLLAMA_API_KEY", resolved.OLLAMA_API_KEY);
  put("VECTORA_TOKEN", vault.account?.token);
  return resolved;
}
