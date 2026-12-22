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
    expect(notice).toContain("@vectora/engine");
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
