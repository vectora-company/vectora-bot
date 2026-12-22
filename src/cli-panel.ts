import { randomBytes } from "node:crypto";
import { resolve } from "node:path";
import { ControlPanel } from "./panel.js";
import { SessionStore } from "./session-store.js";

export async function runCliPanel(env: NodeJS.ProcessEnv, signal?: AbortSignal): Promise<void> {
  const host = env.VECTORA_PANEL_HOST?.trim() || "127.0.0.1";
  const port = Number(env.VECTORA_PANEL_PORT ?? 8787);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error("VECTORA_PANEL_PORT inválida");
  const loopback = ["127.0.0.1", "::1", "localhost"].includes(host);
  const configuredToken = env.VECTORA_PANEL_TOKEN?.trim();
  if (!loopback && !configuredToken)
    throw new Error("VECTORA_PANEL_TOKEN é obrigatório fora de loopback");
  const token = configuredToken || randomBytes(24).toString("base64url");
  const store = new SessionStore(resolve(env.VECTORA_BOT_DB_PATH?.trim() || "./data/vectora-bot.sqlite"));
  const panel = new ControlPanel({
    store,
    configPath: resolve(env.VECTORA_BOT_CONFIG_PATH?.trim() || "./vectora-bot.config.json"),
    token,
    ...(env.VECTORA_SERVICES_URL?.trim() ? { servicesUrl: env.VECTORA_SERVICES_URL.trim() } : {}),
  });
  const address = await panel.listen(host, port);
  console.error(`Vectora Bot painel (sem chat): http://${address.host}:${address.port}`);
  if (!configuredToken) console.error(`Token local efêmero do painel: ${token}`);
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
    await panel.close();
    store.close();
  }
}
