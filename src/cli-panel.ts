import { randomBytes } from "node:crypto";
import { resolve } from "node:path";
import { networkInterfaces } from "node:os";
import { ControlPanel } from "./panel.js";
import { assertStrongToken, botConfigPath, resolveEnvSecrets } from "./operator-config.js";
import { SessionStore } from "./session-store.js";

export function panelServicesUrl(env: NodeJS.ProcessEnv): string {
  return env.VECTORA_SERVICES_URL?.trim() || "https://services.vectora.company";
}

export function tailscalePanelAddress(): string | undefined {
  return Object.entries(networkInterfaces()).find(([name]) => name === "tailscale0")?.[1]
    ?.find((address) => address.family === "IPv4" && !address.internal)?.address;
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
  const store = new SessionStore(resolve(env.VECTORA_BOT_DB_PATH?.trim() || "./data/vectora-bot.sqlite"));
  const panel = new ControlPanel({
    store,
    configPath: botConfigPath(env),
    token,
    servicesUrl: panelServicesUrl(env),
    credentialsPath: resolve(env.VECTORA_BOT_CREDENTIALS_PATH?.trim() ||
      "./data/vectora-bot-credentials.json"),
  });
  const address = await panel.listen(host, port);
  console.error(`Vectora Bot painel (sem chat): http://${address.host}:${address.port}`);
  let privatePanel: ControlPanel | undefined;
  const privateHost = loopback ? tailscalePanelAddress() : undefined;
  if (privateHost) {
    privatePanel = new ControlPanel({ store, configPath: botConfigPath(env), token,
      servicesUrl: panelServicesUrl(env), trustedPrivateHost: privateHost });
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
