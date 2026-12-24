import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const root = new URL("../", import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), "utf8");

describe("proveniência e licenças", () => {
  it("NOTICE inventaria os arquivos adaptados do OpenBot e as dependências", () => {
    const notice = read("NOTICE");
    for (const file of ["src/telegram-updates.ts", "src/telegram-render.ts",
      "src/telegram-channel.ts", "src/telegram-api.ts"]) {
      expect(existsSync(new URL(file, root))).toBe(true);
      expect(notice).toContain(file);
      expect(read(file)).toContain("OpenBot");
    }
    expect(notice).toContain("Synthetify Labs");
    expect(notice).toContain("@vectora-ai/engine");
    expect(notice).toContain("zod");
    expect(notice).toContain("@whiskeysockets/baileys");
  });

  it("toda dependência de runtime tem licença registrada", () => {
    const pkg = JSON.parse(read("package.json")) as {
      dependencies: Record<string, string>;
      peerDependencies?: Record<string, string>;
    };
    const provenance = read("docs/provenance.md");
    for (const name of [...Object.keys(pkg.dependencies),
      ...Object.keys(pkg.peerDependencies ?? {})]) {
      expect(provenance).toContain(name);
    }
    expect(provenance).toContain("AGPL-3.0-only");
    expect(provenance).toContain("MIT");
    expect(provenance).toContain("provisória");
  });
});

describe("pin da Engine e distribuição", () => {
  it("ENGINE_REV da CI é igual ao do Dockerfile", () => {
    const ci = read(".github/workflows/ci.yml").match(/ENGINE_REV:\s*([0-9a-f]{40})/)?.[1];
    const docker = read("Dockerfile").match(/ARG ENGINE_REV=([0-9a-f]{40})/)?.[1];
    expect(ci).toBeTruthy();
    expect(docker).toBe(ci);
  });
  it("actions pinadas por SHA e Rust pinado", () => {
    const ci = read(".github/workflows/ci.yml");
    for (const line of ci.split("\n").filter((l) => l.includes("uses:")))
      expect(line).toMatch(/@[0-9a-f]{40}\b/);
    expect(ci).toContain("# 1.95.0");
    expect(read("Dockerfile")).toContain("--default-toolchain 1.95.0");
  });
  it("standalone copia Baileys, assets e NOTICE; imagem tem healthcheck e config persistente", () => {
    const build = read("scripts/build.ts");
    expect(build).toContain("@whiskeysockets/baileys");
    expect(build).toContain('cp("assets"');
    expect(build).toContain('cp("NOTICE"');
    const docker = read("Dockerfile");
    expect(docker).toContain("HEALTHCHECK");
    expect(docker).toContain("VECTORA_BOT_CONFIG_PATH=/data/vectora-bot.json");
    expect(read(".dockerignore")).toContain("*.pem");
    const k8s = read("deploy/kubernetes/bot.yaml");
    expect(k8s).toContain("defaultMode: 0400");
    expect(k8s).toContain("readOnlyRootFilesystem: true");
    expect(k8s).toContain("limits:");
  });
});
