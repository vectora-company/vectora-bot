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
    expect(pkg.name).toBe("@vectora-ai/bot");
    expect(pkg.bin["vectora-bot"]).toBe("./dist/cli.js");
  });
});

describe.runIf(process.env.VECTORA_TEST_ENGINE === "1")("backup/restore do ledger", () => {
  it("backup online verificado e restore pela CLI", async () => {
    const { mkdtempSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const dir = mkdtempSync(join(tmpdir(), "vectora-backup-"));
    const dbPath = join(dir, "bot.sqlite");
    const backupPath = join(dir, "backup.sqlite");
    const { SessionStore } = await import("./session-store.js");
    const store = new SessionStore(dbPath);
    store.claimMessage({ operator: "op", channel: "cli", user: "alice", thread: "t", id: "m1", text: "oi" });
    store.close();
    const env = { VECTORA_BOT_DB_PATH: dbPath };
    const backup = capture();
    expect(await main(["backup", backupPath], env, backup.io)).toBe(0);
    expect(backup.lines.join("\n")).toContain("verified");
    const restore = capture();
    expect(await main(["restore", backupPath], env, restore.io)).toBe(0);
    expect(restore.lines.join("\n")).toContain("restored");
    const engine = capture();
    expect(await main(["engine"], env, engine.io)).toBe(0);
    expect(engine.lines.join("\n")).toContain('"contracts"');
    expect(engine.lines.join("\n")).toContain('"chat": 1');
  });
});
