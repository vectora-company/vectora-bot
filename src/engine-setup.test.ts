import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { planSetup, prepareClone } from "../scripts/postinstall.mjs";
import { preparedManifest } from "../scripts/engine-config.mjs";
import { resolveEngine } from "./engine-path.js";

const temporary: string[] = [];
function directory() {
  const dir = mkdtempSync(join(tmpdir(), "vectora-setup-"));
  temporary.push(dir);
  return dir;
}
function git(dir: string, ...args: string[]) {
  return execFileSync("git", ["-C", dir, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}
afterEach(() => {
  for (const dir of temporary.splice(0)) rmSync(dir, { recursive: true, force: true });
});
function fixture() {
  const root = directory();
  const repo = directory();
  git(repo, "init");
  git(repo, "config", "user.email", "test@example.invalid");
  git(repo, "config", "user.name", "Test");
  const binding = join(repo, "bindings", "typescript");
  mkdirSync(join(binding, "dist"), { recursive: true });
  mkdirSync(join(binding, "native"));
  writeFileSync(join(binding, "package.json"), "{}");
  writeFileSync(join(binding, "dist", "index.js"), "export {};");
  writeFileSync(join(binding, "native", `vectora_engine.${process.platform}-${process.arch}-gnu.node`), "");
  git(repo, "add", ".");
  git(repo, "commit", "-m", "fixture");
  const revision = git(repo, "rev-parse", "HEAD");
  writeFileSync(join(root, "engine.json"), JSON.stringify({
    repository: repo, revision, bindingPath: "bindings/typescript", chatContractVersion: 1,
  }));
  const target = join(directory(), "engine");
  const env = { VECTORA_ENGINE_HOME: target };
  const plan = planSetup(env, { packageRoot: root, force: true });
  return { root, repo, revision, target, env, plan };
}
describe("prepared Engine provenance", () => {
  it("rejects dirty checkouts and mismatched origins without modifying them", () => {
    const { target, plan } = fixture();
    prepareClone(plan);
    writeFileSync(join(target, "local-change"), "keep");
    expect(() => prepareClone(plan)).toThrow("local changes");
    expect(readFileSync(join(target, "local-change"), "utf8")).toBe("keep");
    rmSync(join(target, "local-change"));
    git(target, "remote", "set-url", "origin", "/different");
    expect(() => prepareClone(plan)).toThrow("different origin");
  });
  it("requires matching revision, contract and clean checkout at runtime", () => {
    const { root, target, env, plan, revision, repo } = fixture();
    prepareClone(plan);
    expect(resolveEngine(env, root)?.built).toBe(false);
    writeFileSync(preparedManifest(target), JSON.stringify({
      requested: revision, revision, repository: repo, chatContractVersion: 1,
    }));
    expect(resolveEngine(env, root)?.built).toBe(true);
    writeFileSync(join(target, "changed"), "dirty");
    expect(resolveEngine(env, root)?.built).toBe(false);
    rmSync(join(target, "changed"));
    writeFileSync(preparedManifest(target), JSON.stringify({
      requested: revision, revision, repository: repo, chatContractVersion: 2,
    }));
    expect(resolveEngine(env, root)?.built).toBe(false);
  });
  it("prefers the packaged binding over an old prepared checkout", () => {
    const { root, env, plan } = fixture();
    prepareClone(plan);
    const bundled = join(root, "node_modules", "@vectora", "engine");
    mkdirSync(join(bundled, "dist"), { recursive: true });
    mkdirSync(join(bundled, "native"));
    writeFileSync(join(bundled, "package.json"), "{}");
    writeFileSync(join(bundled, "dist", "index.js"), "export {};");
    writeFileSync(join(bundled, "native", `vectora_engine.${process.platform}-${process.arch}-gnu.node`), "");
    expect(resolveEngine(env, root)?.source).toBe("bundled");
  });
});
