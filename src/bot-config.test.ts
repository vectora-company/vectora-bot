import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  defaultBotConfig, loadBotConfig, migrateBotConfig, resolveRepositoryConfig, saveBotConfig,
} from "./bot-config.js";

function tempPath(): string {
  return join(mkdtempSync(join(tmpdir(), "vectora-bot-config-")), "config.json");
}

describe("versioned bot configuration", () => {
  it("defaults to selected repositories and pt-BR", () => {
    const config = defaultBotConfig();
    expect(config.version).toBe(4);
    expect(config.language).toBe("pt-BR");
    expect(resolveRepositoryConfig(config, "owner/repo").enabled).toBe(false);
  });

  it("resolves all/selected, language override and combined rules", () => {
    const config = migrateBotConfig({
      version: 1,
      language: "en",
      repositories: { mode: "selected", names: ["Owner/Repo"] },
      rules: "Regra global.",
      repositoryOverrides: { "owner/repo": { language: "pt-BR", rules: "Regra do repo." } },
    });
    expect(resolveRepositoryConfig(config, "owner/repo")).toEqual({
      enabled: true, language: "pt-BR", rules: "Regra global.\n\nRegra do repo.",
    });
    expect(resolveRepositoryConfig(config, "owner/other").enabled).toBe(false);
    const all = migrateBotConfig({ version: 1, repositories: { mode: "all", names: [] } });
    expect(resolveRepositoryConfig(all, "any/repo").enabled).toBe(true);
  });

  it("rejects unknown keys, bad repositories and bad languages", () => {
    expect(() => migrateBotConfig({ version: 1, secret: "nope" })).toThrow();
    expect(() => migrateBotConfig({
      version: 1, repositories: { mode: "selected", names: ["../repo"] },
    })).toThrow();
    expect(() => migrateBotConfig({ version: 1, language: "not a language!" })).toThrow();
  });

  it("persists overrides and restores global settings after clearing them", () => {
    const path = tempPath();
    const config = migrateBotConfig({
      version: 3, language: "en", rules: "Global",
      repositories: { mode: "selected", names: ["Owner/Repo"] },
      repositoryOverrides: { "Owner/Repo": { language: "pt-BR", rules: "Specific" } },
    });
    saveBotConfig(path, config);
    expect(resolveRepositoryConfig(loadBotConfig(path), "OWNER/REPO")).toEqual({
      enabled: true, language: "pt-BR", rules: "Global\n\nSpecific",
    });
    saveBotConfig(path, { ...config, repositoryOverrides: {} }, config);
    expect(resolveRepositoryConfig(loadBotConfig(path), "owner/repo")).toEqual({
      enabled: true, language: "en", rules: "Global",
    });
  });

  it("migrates the unversioned legacy format and refuses future versions", () => {
    const migrated = migrateBotConfig({ language: "en", repositories: ["owner/repo"] });
    expect(migrated.version).toBe(4);
    expect(migrated.repositories).toEqual({ mode: "selected", names: ["owner/repo"] });
    expect(() => migrateBotConfig({ version: 99 })).toThrow(/Unsupported/);
  });

  it("loads defaults when absent, fails on corrupt JSON and saves atomically", () => {
    const path = tempPath();
    expect(loadBotConfig(path)).toEqual(defaultBotConfig());
    writeFileSync(path, "{broken");
    expect(() => loadBotConfig(path)).toThrow(/not valid JSON/);
    expect(readFileSync(path, "utf8")).toBe("{broken");

    expect(() => saveBotConfig(path, defaultBotConfig())).toThrow(/not valid JSON/);
    expect(readFileSync(path, "utf8")).toBe("{broken");
    rmSync(path);
    const saved = saveBotConfig(path, migrateBotConfig({
      version: 1, repositories: { mode: "all", names: [] },
    }));
    expect(loadBotConfig(path)).toEqual(saved);
    expect(statSync(path).mode & 0o777).toBe(0o600);
  });
});
