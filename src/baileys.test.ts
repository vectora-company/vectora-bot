import { describe, expect, it } from "vitest";

// Baileys é dependência real do Bot: o import deve funcionar offline, sem
// conectar nem parear. O smoke com conta real depende do operador.
describe("Baileys instalada", () => {
  it("importa o módulo e expõe a superfície usada pelo canal", async () => {
    const baileys = await import("@whiskeysockets/baileys") as unknown as {
      default: unknown;
      useMultiFileAuthState: unknown;
      DisconnectReason: { loggedOut: number };
    };
    expect(typeof baileys.default).toBe("function");
    expect(typeof baileys.useMultiFileAuthState).toBe("function");
    expect(baileys.DisconnectReason.loggedOut).toBe(401);
  });
});
