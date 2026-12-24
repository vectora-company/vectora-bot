import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { networkInterfaces } from "node:os";
import { ControlPanel } from "./panel.js";
import { assertStrongToken, botConfigPath, resolveEnvSecrets } from "./operator-config.js";
import { SessionStore } from "./session-store.js";
import { GitHubAppResolver } from "./github-app.js";
import { loadBotConfig, resolveRepositoryConfig } from "./bot-config.js";

export function panelServicesUrl(env: NodeJS.ProcessEnv): string {
  return env.VECTORA_SERVICES_URL?.trim() || "https://services.vectora.company";
}

export function tailscalePanelAddress(): string | undefined {
  return Object.entries(networkInterfaces()).find(([name]) => name === "tailscale0")?.[1]
    ?.find((address) => address.family === "IPv4" && !address.internal)?.address;
}

function panelPullRequestSource(env: NodeJS.ProcessEnv, configPath: string) {
  const appId = env.VECTORA_GITHUB_APP_ID?.trim();
  const keyPath = env.VECTORA_GITHUB_PRIVATE_KEY_PATH?.trim();
  const repositoryList = env.VECTORA_GITHUB_REPOSITORIES?.split(",").map((value) => value.trim()).filter(Boolean) ?? [];
  const installations = env.VECTORA_GITHUB_INSTALLATIONS?.split(",").map((value) => Number(value.trim())) ?? [];
  if (!appId || !keyPath || !repositoryList.length || !installations.length) return undefined;

  let app: GitHubAppResolver;
  try {
    app = new GitHubAppResolver({ appId, privateKey: readFileSync(keyPath, "utf8"),
      repositories: repositoryList, installations });
  } catch {
    // Painel e login continuam funcionando; a triagem mostra indisponibilidade
    // se a configuração da App estiver presente mas inválida.
    return async () => { throw new Error("GitHub App unavailable"); };
  }
  return async () => {
    const config = loadBotConfig(configPath);
    const enabled = repositoryList.slice(0, 50).filter((repository) =>
      resolveRepositoryConfig(config, repository).enabled);
    const results = await Promise.all(enabled.map(async (repository) => {
      try { return { repository, items: await app.listOpenPullRequests(repository) }; }
      catch { return { repository, items: null }; }
    }));
    const pullRequests = results.flatMap((result) => result.items ?? []);
    return {
      botLogin: await app.botLogin().catch(() => null),
      pullRequests: pullRequests.sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt)).slice(0, 500),
      unavailableRepositories: results.filter((result) => result.items === null).map((result) => result.repository),
    };
  };
}

export async function runCliPanel(rawEnv: NodeJS.ProcessEnv, signal?: AbortSignal): Promise<void> {
  const env = resolveEnvSecrets(rawEnv);
  const host = env.VECTORA_PANEL_HOST?.trim() || "127.0.0.1";
  const port = Number(env.VECTORA_PANEL_PORT ?? 8787);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error("VECTORA_PANEL_PORT inválida");
  const loopback = ["127.0.0.1", "::1", "localhost"].includes(host);
  const configuredToken = env.VECTORA_PANEL_TOKEN?.trim();
  assertStrongToken("VECTORA_PANEL_TOKEN", configuredToken);
  if (!loopback && !configuredToken)
    throw new Error("VECTORA_PANEL_TOKEN é obrigatório fora de loopback");
  const token = configuredToken || randomBytes(24).toString("base64url");
  const configPath = botConfigPath(env);
  const pullRequests = panelPullRequestSource(env, configPath);
  const store = new SessionStore(resolve(env.VECTORA_BOT_DB_PATH?.trim() || "./data/vectora-bot.sqlite"));
  const panel = new ControlPanel({
    store,
    configPath,
    token,
    servicesUrl: panelServicesUrl(env),
    credentialsPath: resolve(env.VECTORA_BOT_CREDENTIALS_PATH?.trim() ||
      "./data/vectora-bot-credentials.json"),
    ...(pullRequests ? { pullRequests } : {}),
  });
  const address = await panel.listen(host, port);
  console.error(`Vectora Bot painel (sem chat): http://${address.host}:${address.port}`);
  let privatePanel: ControlPanel | undefined;
  const privateHost = loopback ? tailscalePanelAddress() : undefined;
  if (privateHost) {
    privatePanel = new ControlPanel({ store, configPath, token,
      servicesUrl: panelServicesUrl(env), trustedPrivateHost: privateHost,
      ...(pullRequests ? { pullRequests } : {}) });
    try {
      const privateAddress = await privatePanel.listen(privateHost, address.port);
      console.error(`Vectora Bot via Tailscale: http://${privateAddress.host}:${privateAddress.port}`);
    } catch {
      console.error("Vectora Bot: não foi possível abrir o painel na interface Tailscale");
      privatePanel = undefined;
    }
  }
  try {
    await new Promise<void>((resolveWait) => {
      if (signal) {
        if (signal.aborted) return resolveWait();
        signal.addEventListener("abort", () => resolveWait(), { once: true });
      } else {
        process.once("SIGINT", resolveWait);
        process.once("SIGTERM", resolveWait);
      }
    });
  } finally {
    await privatePanel?.close();
    await panel.close();
    store.close();
  }
}
