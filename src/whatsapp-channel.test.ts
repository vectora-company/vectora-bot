import { afterEach, describe, expect, it, vi } from "vitest";
import { SessionStore } from "./session-store.js";
import {
  WhatsAppChannel,
  normalizeWhatsAppUser,
  whatsappChunks,
  type WhatsAppInbound,
  type WhatsAppSocket,
} from "./whatsapp-channel.js";

const stores: SessionStore[] = [];
afterEach(() => stores.splice(0).forEach((store) => store.close()));
function setup(allowedChats?: string[]) {
  const store = new SessionStore(":memory:");
  stores.push(store);
  const sent: { jid: string; text: string }[] = [];
  let listener: ((event: { messages: WhatsAppInbound[] }) => void) | undefined;
  const socket: WhatsAppSocket = {
    user: { id: "5511999999999:1@s.whatsapp.net" },
    ev: {
      on(event, fn) {
        if (event === "messages.upsert") listener = fn as typeof listener;
      },
    },
    sendMessage: vi.fn(async (jid, content) => {
      sent.push({ jid, text: content.text });
      return { key: { id: `out-${sent.length}`, remoteJid: jid } };
    }),
  };
  const channel = new WhatsAppChannel({
    store, operator: "local", allowedUsers: ["+55 11 98888-7777"],
    ...(allowedChats ? { allowedChats } : {}),
  });
  const receive = vi.fn(async (_message: unknown) => {});
  const approve = vi.fn(async () => {});
  channel.attach({ receive, approve });
  channel.bind(socket);
  return { store, channel, socket, sent, receive, approve,
    emit: (messages: WhatsAppInbound[]) => listener?.({ messages }) };
}
const dm = (id: string, text: string, from = "5511988887777@s.whatsapp.net"): WhatsAppInbound => ({
  key: { id, remoteJid: from }, message: { conversation: text },
});

describe("WhatsApp channel", () => {
  it("normalizes users and chunks without losing text", () => {
    expect(normalizeWhatsAppUser("5511988887777:2@s.whatsapp.net")).toBe("5511988887777");
    expect(whatsappChunks("a ".repeat(3000)).join(" ").replace(/\s+/g, " ").trim())
      .toBe("a ".repeat(3000).trim());
  });

  it("authorizes, deduplicates and isolates conversations", async () => {
    const h = setup();
    h.emit([dm("1", "olá"), dm("1", "olá"), dm("2", "spam", "5511000000000@s.whatsapp.net")]);
    await h.channel.drain();
    expect(h.receive).toHaveBeenCalledTimes(1);
    expect(h.receive.mock.calls[0]?.[0]).toMatchObject({
      channel: "whatsapp", user: "5511988887777",
      thread: "5511988887777@s.whatsapp.net", text: "olá",
    });
  });

  it("requires mention in groups and approval code from the requester", async () => {
    const h = setup(["120363@g.us"]);
    const group: WhatsAppInbound = {
      key: { id: "g1", remoteJid: "120363@g.us", participant: "5511988887777@s.whatsapp.net" },
      message: { conversation: "sem menção" },
    };
    h.emit([group]);
    await h.channel.drain();
    expect(h.receive).not.toHaveBeenCalled();
    const identity = { channel: "whatsapp", operator: "local",
      user: "5511988887777", thread: "120363@g.us" };
    await h.channel.requestApproval(identity, "turn-1",
      { tool_name: "note.save", binding_digest: "digest" } as never,
      { text: "segredo operacional" });
    const approvalText = h.sent.map((item) => item.text).join("\n");
    expect(approvalText).toContain("segredo operacional");
    const code = /aprovar ([A-F0-9]{12})/.exec(approvalText)?.[1];
    expect(code).toBeTruthy();
    h.emit([dm("a1", `aprovar ${code}`)]);
    await h.channel.drain();
    expect(h.approve).toHaveBeenCalledWith(expect.objectContaining({
      turnId: "turn-1", bindingDigest: "digest", approved: true,
    }));
    h.emit([dm("a2", `aprovar ${code}`)]);
    await h.channel.drain();
    expect(h.approve).toHaveBeenCalledTimes(1);
  });

  it("replays inbox after restart and records chunk deliveries", async () => {
    const dbPath = `/tmp/vectora-whatsapp-${Date.now()}.sqlite`;
    const first = new SessionStore(dbPath);
    stores.push(first);
    const failing = new WhatsAppChannel({
      store: first, operator: "local", allowedUsers: ["5511988887777"],
    });
    failing.attach({
      receive: async () => { throw new Error("host down"); },
      approve: async () => {},
    });
    let listener: ((event: { messages: WhatsAppInbound[] }) => void) | undefined;
    const socket: WhatsAppSocket = {
      user: { id: "5511999999999@s.whatsapp.net" },
      ev: { on(event, fn) { if (event === "messages.upsert") listener = fn as typeof listener; } },
      sendMessage: async () => ({ key: { id: "out" } }),
    };
    failing.bind(socket);
    listener?.({ messages: [dm("restart", "depois")] });
    await failing.drain();
    first.close();
    stores.splice(stores.indexOf(first), 1);

    const second = new SessionStore(dbPath);
    stores.push(second);
    const receive = vi.fn(async (_message: unknown) => {});
    const recovered = new WhatsAppChannel({
      store: second, operator: "local", allowedUsers: ["5511988887777"],
    });
    recovered.attach({ receive, approve: async () => {} });
    recovered.bind(socket);
    await recovered.drain();
    expect(receive).toHaveBeenCalledTimes(1);

    const send = vi.fn(async () => ({ key: { id: "sent" } }));
    recovered.bind({ ...socket, sendMessage: send });
    const identity = { channel: "whatsapp", operator: "local",
      user: "5511988887777", thread: "5511988887777@s.whatsapp.net" };
    await recovered.send(identity, "x".repeat(5000), "delivery-1");
    const calls = send.mock.calls.length;
    await recovered.send(identity, "x".repeat(5000), "delivery-1");
    expect(send).toHaveBeenCalledTimes(calls);
    expect(calls).toBeGreaterThan(1);
  });
});
