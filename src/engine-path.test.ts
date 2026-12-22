import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  engineCandidates,
  preparedEngineDir,
  readEnginePin,
  resolveEngine,
  userDataDir,
} from "./engine-path.js";
import { planSetup } from "../scripts/postinstall.mjs";

const roots: string[] = [];
function fixture(): string {
  const root = mkdtempSync(join(tmpdir(), "vectora-bot-test-"));
  roots.push(root);
  writeFileSync(join(root, "engine.json"), JSON.stringify({
    repository: "https://example.invalid/engine.git",
    revision: "a".repeat(40),
    chatContractVersion: 1,
    bindingPath: "bindings/typescript",
  }));
  return root;
}
function fakeBinding(root: string, built: boolean): string {
  const binding = join(root, "bindings", "typescript");
  mkdirSync(join(binding, "native"), { recursive: true });
  writeFileSync(join(binding, "package.json"), JSON.stringify({ name: "@vectora/engine" }));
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
  it("uses per-OS user data directories", () => {
    expect(userDataDir({}, "linux", "/home/op")).toBe("/home/op/.local/share");
    expect(userDataDir({ XDG_DATA_HOME: "/data" }, "linux", "/home/op")).toBe("/data");
    expect(userDataDir({}, "darwin", "/home/op")).toBe("/home/op/Library/Application Support");
    expect(userDataDir({ LOCALAPPDATA: "C:\\Users\\op\\AppData\\Local" }, "win32", "C:\\Users\\op"))
      .toBe("C:\\Users\\op\\AppData\\Local");
    expect(preparedEngineDir({}, "linux", "/home/op"))
      .toBe("/home/op/.local/share/vectora-bot/engine");
    expect(preparedEngineDir({ VECTORA_ENGINE_HOME: "/opt/engine" }, "linux", "/home/op"))
      .toBe("/opt/engine");
  });

  it("orders override, sibling, prepared, bundled", () => {
    const root = fixture();
    const sources = engineCandidates(
      { VECTORA_ENGINE_PATH: "/elsewhere/engine" }, root, "linux", "/home/op",
    ).map((candidate) => candidate.source);
    expect(sources).toEqual(["override", "bundled", "prepared"]);
  });

  it("accepts the binding directory itself as override and reports built state", () => {
    const root = fixture();
    const engineRoot = fixture();
    const binding = fakeBinding(engineRoot, true);
    const resolved = resolveEngine({ VECTORA_ENGINE_PATH: binding }, root, "linux", "/home/op");
    expect(resolved?.source).toBe("override");
    expect(resolved?.bindingDir).toBe(binding);
    expect(resolved?.built).toBe(true);
  });

  it("does not fall through an existing but unbuilt override", () => {
    const root = fixture();
    const engineRoot = fixture();
    fakeBinding(engineRoot, false);
    const resolved = resolveEngine({ VECTORA_ENGINE_PATH: engineRoot }, root, "linux", "/home/op");
    expect(resolved?.source).toBe("override");
    expect(resolved?.built).toBe(false);
  });

  it("reads the real pin from the repo", () => {
    const pin = readEnginePin();
    expect(pin.repository).toContain("vectora-company/engine");
    expect(pin.revision).toMatch(/^[a-f0-9]{40}$/);
    expect(pin.bindingPath).toBe("bindings/typescript");
  });
});

describe("postinstall plan", () => {
  it("targets the user data directory with the pinned revision", () => {
    const root = fixture();
    const plan = planSetup({}, { packageRoot: root, platform: "linux", home: "/home/op" });
    expect(plan.target).toBe("/home/op/.local/share/vectora-bot/engine");
    expect(plan.bindingDir).toBe("/home/op/.local/share/vectora-bot/engine/bindings/typescript");
    expect(plan.revision).toBe("a".repeat(40));
    expect(plan.skip).toBeNull();
  });

  it("honors overrides and skip flags", () => {
    const root = fixture();
    const plan = planSetup(
      {
        VECTORA_ENGINE_HOME: "/opt/engine",
        VECTORA_ENGINE_REPO: "git@example.invalid:engine.git",
        VECTORA_ENGINE_REF: "main",
        VECTORA_ENGINE_SKIP_POSTINSTALL: "1",
      },
      { packageRoot: root, platform: "linux", home: "/home/op" },
    );
    expect(plan.target).toBe("/opt/engine");
    expect(plan.repository).toBe("git@example.invalid:engine.git");
    expect(plan.revision).toBe("main");
    expect(plan.skip).toContain("SKIP");
  });

  it("skips in a source checkout unless forced", () => {
    const root = fixture();
    mkdirSync(join(root, ".git"));
    expect(planSetup({}, { packageRoot: root }).skip).toContain("source checkout");
    expect(planSetup({}, { packageRoot: root, force: true }).skip).toBeNull();
  });
});
