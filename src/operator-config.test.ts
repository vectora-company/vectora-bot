import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { defaultBotConfig, saveBotConfig } from "./bot-config.js";
import {
  assertChannelEnabled, assertProviderUrl, assertStrongToken, botConfigPath,
  DeclarativeConfigReloader, effectiveAllowedUsers, hostOptionsFromConfig,
  loadDeclarativeConfig, resolveEnvSecrets,
} from "./operator-config.js";

describe("configuração do operador", () => {
  it("caminho padrão único entre serve, panel e config-check", () => {
    expect(botConfigPath({})).toMatch(/data\/vectora-bot\.json$/);
    expect(botConfigPath({ VECTORA_BOT_CONFIG_PATH: "/tmp/x.json" })).toBe("/tmp/x.json");
  });
  it("segredos *_FILE e tokens fracos recusados", () => {
    const dir = mkdtempSync(join(tmpdir(), "vectora-secret-"));
    const file = join(dir, "token");
    writeFileSync(file, "segredo-longo-o-bastante\n");
    const env = resolveEnvSecrets({ VECTORA_REVIEW_TOKEN_FILE: file });
    expect(env.VECTORA_REVIEW_TOKEN).toBe("segredo-longo-o-bastante");
    expect(() => resolveEnvSecrets({ X_FILE: join(dir, "nada") })).toThrow(/X_FILE/);
    expect(() => assertStrongToken("T", "curto")).toThrow(/16/);
    expect(() => assertStrongToken("T", "x".repeat(16))).not.toThrow();
  });
  it("provider http remoto recusado sem opt-in; loopback livre", () => {
    expect(() => assertProviderUrl("U", "http://api.example.com/v1", {})).toThrow(/https/);
    expect(() => assertProviderUrl("U", "http://localhost:11434/v1", {})).not.toThrow();
    expect(() => assertProviderUrl("U", "http://api.example.com/v1",
      { VECTORA_ALLOW_INSECURE_PROVIDER: "true" })).not.toThrow();
  });
  it("persona/provider/canais/orçamento do arquivo chegam ao host; reload vê mudança", () => {
    const dir = mkdtempSync(join(tmpdir(), "vectora-op-"));
    const path = join(dir, "config.json");
    const env = { VECTORA_BOT_CONFIG_PATH: path, VECTORA_ENGINE_API_KEY: "k" };
    // Sem arquivo: canal habilitado pelo comando, allowlist do ambiente.
    const absent = loadDeclarativeConfig(env);
    expect(absent.fromFile).toBe(false);
    expect(() => assertChannelEnabled(absent, "telegram")).not.toThrow();
    expect(effectiveAllowedUsers(absent, "telegram", ["1"])).toEqual(["1"]);

    const config = defaultBotConfig();
    config.persona = { name: "Luna", instructions: "Seja direta." };
    config.provider = { ...config.provider, baseUrl: "https://api.example.com/v1", model: "m1", profiles: [], fallback: [] };
    config.channels.telegram = { enabled: false, allowedUsers: ["42"], allowedThreads: [] };
    config.budgets = { tokensPerDay: 1000 };
    const saved = saveBotConfig(path, config);
    const reloader = new DeclarativeConfigReloader(env);
    const declarative = reloader.current();
    expect(declarative.fromFile).toBe(true);
    expect(() => assertChannelEnabled(declarative, "telegram")).toThrow(/desabilitado/);
    expect(effectiveAllowedUsers(declarative, "telegram", ["1"])).toEqual(["42"]);
    const options = hostOptionsFromConfig(declarative, env,
      { operator: "op", baseUrl: "http://localhost/v1", model: "env-model" });
    expect(options.baseUrl).toBe("https://api.example.com/v1");
    expect(options.model).toBe("m1");
    expect(options.persona).toContain("Luna");
    expect(options.persona).toContain("Seja direta.");
    expect(options.tokensPerDay).toBe(1000);
    // Reload: salvar de novo é visto sem reiniciar.
    config.language = "en";
    saveBotConfig(path, config, saved);
    expect(reloader.current().config.language).toBe("en");
  });
});
