import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import {
  INBOX_MAX_ATTEMPTS, deleteInboxRow, dueInboxRows, ensureInboxColumns, failInboxRow,
} from "./inbox.js";

describe("inbox durável dos canais", () => {
  it("backoff, dead-letter e parse isolado por linha", () => {
    const db = new DatabaseSync(":memory:");
    db.exec(`CREATE TABLE slack_inbox (id TEXT PRIMARY KEY, event TEXT NOT NULL,
      created_at INTEGER NOT NULL)`);
    ensureInboxColumns(db, "slack_inbox");
    ensureInboxColumns(db, "slack_inbox"); // idempotente
    db.prepare("INSERT INTO slack_inbox(id,event,created_at) VALUES ('a','{}',1),('b','lixo',2)").run();
    expect(dueInboxRows(db, "slack_inbox", "id", 1000).map((row) => row.key)).toEqual(["a", "b"]);
    // Falha agenda backoff: some das devidas até available_at.
    expect(failInboxRow(db, "slack_inbox", "id", "a", 1000, new Error("host caiu"))).toBe(false);
    expect(dueInboxRows(db, "slack_inbox", "id", 1000).map((row) => row.key)).toEqual(["b"]);
    expect(dueInboxRows(db, "slack_inbox", "id", 1000 + 5_000).map((row) => row.key)).toEqual(["a", "b"]);
    // Teto de tentativas move para dead-letter, fora do caminho.
    let dead = false;
    for (let i = 1; i < INBOX_MAX_ATTEMPTS; i++)
      dead = failInboxRow(db, "slack_inbox", "id", "a", 1000, new Error("host caiu"));
    expect(dead).toBe(true);
    expect(dueInboxRows(db, "slack_inbox", "id", Number.MAX_SAFE_INTEGER)
      .map((row) => row.key)).toEqual(["b"]);
    const row = db.prepare("SELECT attempts,dead,last_error FROM slack_inbox WHERE id='a'").get();
    expect(row).toMatchObject({ attempts: INBOX_MAX_ATTEMPTS, dead: 1, last_error: "host caiu" });
    deleteInboxRow(db, "slack_inbox", "id", "b");
    expect(dueInboxRows(db, "slack_inbox", "id", Number.MAX_SAFE_INTEGER)).toEqual([]);
    db.close();
  });
});
