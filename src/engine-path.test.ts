import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  engineCandidates,
  engineSetupHint,
  resolveEngine,
  siblingEngineRoot,
} from "./engine-path.js";

const roots: string[] = [];
function fixture(): string {
  const root = mkdtempSync(join(tmpdir(), "vectora-bot-test-"));
  roots.push(root);
  return root;
}
function fakeBinding(engineRoot: string, built: boolean): string {
  const binding = join(engineRoot, "bindings", "typescript");
  mkdirSync(join(binding, "native"), { recursive: true });
  writeFileSync(join(binding, "package.json"), JSON.stringify({ name: "@vectora-ai/engine" }));
  if (built) {
    mkdirSync(join(binding, "dist"), { recursive: true });
    writeFileSync(join(binding, "dist", "index.js"), "export {};\n");
    writeFileSync(join(binding, "native", `vectora_engine.${process.platform}-${process.arch}-gnu.node`), "");
  }
  return binding;
}
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe("Engine path resolution", () => {
  it("orders override, sibling, bundled", () => {
    const root = fixture();
    const sources = engineCandidates({ VECTORA_ENGINE_PATH: "/elsewhere/engine" }, root)
      .map((candidate) => candidate.source);
    expect(sources).toEqual(["override", "sibling", "bundled"]);
    expect(siblingEngineRoot(join(root, "vectora-bot"))).toBe(join(root, "engine"));
  });

  it("resolves the sibling checkout ../engine", () => {
    const workspace = fixture();
    const botRoot = join(workspace, "vectora-bot");
    mkdirSync(botRoot, { recursive: true });
    const binding = fakeBinding(join(workspace, "engine"), true);
    const resolved = resolveEngine({}, botRoot);
    expect(resolved?.source).toBe("sibling");
    expect(resolved?.bindingDir).toBe(binding);
    expect(resolved?.built).toBe(true);
  });

  it("accepts the binding directory itself as override and reports built state", () => {
    const root = fixture();
    const binding = fakeBinding(fixture(), true);
    const resolved = resolveEngine({ VECTORA_ENGINE_PATH: binding }, root);
    expect(resolved?.source).toBe("override");
    expect(resolved?.bindingDir).toBe(binding);
    expect(resolved?.built).toBe(true);
  });

  it("does not fall through an existing but unbuilt sibling", () => {
    const workspace = fixture();
    const botRoot = join(workspace, "vectora-bot");
    mkdirSync(botRoot, { recursive: true });
    fakeBinding(join(workspace, "engine"), false);
    const resolved = resolveEngine({}, botRoot);
    expect(resolved?.source).toBe("sibling");
    expect(resolved?.built).toBe(false);
    expect(engineSetupHint(resolved, botRoot)).toContain("not built");
  });

  it("falls back to the bundled binding of a standalone package", () => {
    const root = fixture();
    const bundled = join(root, "node_modules", "@vectora-ai", "engine");
    mkdirSync(join(bundled, "native"), { recursive: true });
    mkdirSync(join(bundled, "dist"), { recursive: true });
    writeFileSync(join(bundled, "package.json"), JSON.stringify({ name: "@vectora-ai/engine" }));
    writeFileSync(join(bundled, "dist", "index.js"), "export {};\n");
    writeFileSync(join(bundled, "native", `vectora_engine.${process.platform}-${process.arch}-gnu.node`), "");
    const resolved = resolveEngine({}, root);
    expect(resolved?.source).toBe("bundled");
    expect(resolved?.built).toBe(true);
  });

  it("explains the sibling layout when the Engine is missing", () => {
    const workspace = fixture();
    const botRoot = join(workspace, "vectora-bot");
    mkdirSync(botRoot, { recursive: true });
    expect(resolveEngine({}, botRoot)).toBeNull();
    const hint = engineSetupHint(null, botRoot);
    expect(hint).toContain(join(workspace, "engine"));
    expect(hint).toContain("git clone https://github.com/vectora-workspace-ai/engine.git ../engine");
    expect(hint).toContain("VECTORA_ENGINE_PATH");
    expect(hint).not.toContain("postinstall");
    expect(hint).not.toContain("setup-engine");
  });
});
