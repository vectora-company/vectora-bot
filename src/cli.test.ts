import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { main } from "./cli.js";
import { VERSION } from "./version.js";

function capture() {
  const lines: string[] = [];
  const errors: string[] = [];
  return {
    lines,
    errors,
    io: {
      log: (message: string) => lines.push(message),
      error: (message: string) => errors.push(message),
    },
  };
}

describe("CLI", () => {
  it("prints help and version", async () => {
    const help = capture();
    expect(await main(["--help"], {}, help.io)).toBe(0);
    expect(help.lines.join("\n")).toContain("vectora-bot engine");
    expect(help.lines.join("\n")).not.toContain("setup-engine");
    const version = capture();
    expect(await main(["--version"], {}, version.io)).toBe(0);
    expect(version.lines).toEqual([VERSION]);
  });

  it("rejects unknown commands instead of starting the server", async () => {
    const unknown = capture();
    expect(await main(["dashboard"], {}, unknown.io)).toBe(2);
    expect(unknown.errors.join("\n")).toContain("Unknown command: dashboard");
  });

  it("keeps VERSION in sync with package.json", () => {
    const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as {
      version: string;
      name: string;
      bin: Record<string, string>;
    };
    expect(pkg.version).toBe(VERSION);
    expect(pkg.name).toBe("@vectora/bot");
    expect(pkg.bin["vectora-bot"]).toBe("./dist/cli.js");
  });
});
