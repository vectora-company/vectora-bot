import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { afterEach, describe, expect, it } from "vitest";
import { defaultBotConfig, loadBotConfig } from "./bot-config.js";
import { applyConfigPatch, ConfigConflict, revisions, type ConfigPatch } from "./config-revision.js";

const dirs: string[] = [];
function file() { const dir = mkdtempSync(join(tmpdir(), "vectora-revision-")); dirs.push(dir); return join(dir, "config.json"); }
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });
function patch(name: string, original = "Vectora Bot"): ConfigPatch {
  return { unit: "persona", revision: revisions(defaultBotConfig()).persona,
    changes: [{ path: ["persona", "name"], original: { exists: true, value: original },
      proposed: { exists: true, value: name } }] };
}

describe("configuration transactions", () => {
  it("rejects the entire patch on conflict and permits idempotent retries", () => {
    const path = file();
    applyConfigPatch(path, patch("primeiro"));
    expect(() => applyConfigPatch(path, patch("segundo"))).toThrow(ConfigConflict);
    expect(applyConfigPatch(path, patch("primeiro")).persona.name).toBe("primeiro");
    expect(loadBotConfig(path).persona.name).toBe("primeiro");
  });
  it("merges independent fields and validates dependent fields atomically", () => {
    const path = file();
    applyConfigPatch(path, patch("nome"));
    const p = patch("unused");
    p.changes = [{ path: ["persona", "instructions"], original: { exists: true, value: "" },
      proposed: { exists: true, value: "instruções" } }];
    const result = applyConfigPatch(path, p);
    expect(result.persona).toEqual({ name: "nome", instructions: "instruções" });
    expect(() => applyConfigPatch(path, { ...p, changes: [{ path: ["persona", "__proto__"],
      original: { exists: false }, proposed: { exists: true, value: {} } }] })).toThrow();
  });
  it("fails closed on an abandoned lock", () => {
    const path = file();
    mkdirSync(path + ".lock");
    expect(() => applyConfigPatch(path, patch("nome"))).toThrow(/bloqueada/);
  }, 5000);
  it("serializes independent writes from separate processes", async () => {
    const path = file();
    const run = promisify(execFile);
    const script = 'import {applyConfigPatch} from "./src/config-revision.ts"; applyConfigPatch(process.argv[1], JSON.parse(process.argv[2]));';
    const a = patch("processo A");
    const b: ConfigPatch = { unit: "policy", revision: revisions(defaultBotConfig()).policy,
      changes: [{ path: ["rules"], original: { exists: true, value: "" },
        proposed: { exists: true, value: "regra B" } }] };
    await Promise.all([a, b].map(p => run("bun", ["-e", script, path, JSON.stringify(p)])));
    expect(loadBotConfig(path)).toMatchObject({ persona: { name: "processo A" }, rules: "regra B" });
  });
  it("leaves the previous document intact when the write fails and after restart", () => {
    const path = file();
    applyConfigPatch(path, patch("antes"));
    expect(loadBotConfig(path).persona.name).toBe("antes");
    const blocked = join(path + "-blocked", "config.json");
    writeFileSync(path + "-blocked", "arquivo no lugar do diretório");
    expect(() => applyConfigPatch(blocked, patch("depois"))).toThrow();
    expect(loadBotConfig(path).persona.name).toBe("antes");
  });
});
