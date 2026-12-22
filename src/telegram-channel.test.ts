import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { ChannelApproval, ChannelIdentity, ChannelMessage } from "./channel.js";
import type { ApprovalRequest } from "./engine-contract.js";
import { SessionStore } from "./session-store.js";
import type { SendMessageParams, TelegramApi } from "./telegram-api.js";
import { TelegramChannel } from "./telegram-channel.js";
import { parseTelegramConfig } from "./cli-telegram.js";

class FakeApi implements TelegramApi {
  updates: unknown[] = [];
  sent: SendMessageParams[] = [];
  edited: { chat_id: number; message_id: number; text: string }[] = [];
  answers: { id: string; text?: string }[] = [];
  offsets: (number | undefined)[] = [];
  private nextId = 100;
  async getMe() { return { id: 999, is_bot: true, username: "vectora_bot" }; }
  async getUpdates(offset: number | undefined) {
    this.offsets.push(offset);
    const batch = this.updates;
    this.updates = [];
    return batch;
  }
  async sendMessage(params: SendMessageParams) {
    this.sent.push(params);
    return { message_id: this.nextId++, chat: { id: params.chat_id } };
  }
  async editMessageText(params: { chat_id: number; message_id: number; text: string }) { this.edited.push(params); }
  async deleteMessage() {}
  async setMessageReaction() {}
  async answerCallbackQuery(id: string, text?: string) { this.answers.push({ id, ...(text ? { text } : {}) }); }
}

function fixture(options: { allowedChats?: string[]; now?: () => number } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "bot-telegram-"));
  const store = new SessionStore(join(dir, "operator.sqlite"));
  const api = new FakeApi();
  const received: ChannelMessage[] = [];
  const approvals: ChannelApproval[] = [];
  const channel = new TelegramChannel({
    api, store, operator: "local", botId: "999", botUsername: "vectora_bot",
    allowedUsers: ["42"], log: () => {},
    ...(options.allowedChats ? { allowedChats: options.allowedChats } : {}),
    ...(options.now ? { now: options.now } : {}),
    handlers: {
      receive: async (message) => { received.push(message); },
      approve: async (answer) => { approvals.push(answer); },
    },
  });
  return { dir, store, api, channel, received, approvals,
    close() { store.close(); rmSync(dir, { recursive: true, force: true }); } };
}

const dmUpdate = (updateId: number, userId = 42, text = "olá", messageId = updateId) => ({
  update_id: updateId,
  message: { message_id: messageId, from: { id: userId, is_bot: false },
    chat: { id: userId, type: "private" }, text },
});
const callbackUpdate = (updateId: number, data: string, userId = 42) => ({
  update_id: updateId,
  callback_query: { id: `cb${updateId}`, from: { id: userId, is_bot: false }, data,
    message: { message_id: 100, chat: { id: 42, type: "private" } } },
});
const identity: ChannelIdentity = { channel: "telegram", operator: "local", user: "42", thread: "42:dm" };
const request = {
  contract_version: 1, run_id: "t1", thread_id: "x", turn_id: "t1", call_id: "c1",
  tool_name: "note.save", policy_digest: "p", arguments_digest: "a", binding_digest: "digest-1",
} as ApprovalRequest;

describe("polling, allowlist e dedup", () => {
  it("entrega mensagem autorizada com identidade telegram e persiste offset", async () => {
    const f = fixture();
    try {
      f.api.updates = [dmUpdate(1)];
      expect(await f.channel.pollOnce()).toBe(1);
      await f.channel.drain();
      expect(f.received).toEqual([{ ...identity, id: "42:1", text: "olá" }]);
      f.api.updates = [];
      await f.channel.pollOnce();
      expect(f.api.offsets.at(-1)).toBe(2);
    } finally { f.close(); }
  });

  it("replay do mesmo update_id não reexecuta, nem após reinício", async () => {
    const f = fixture();
    try {
      f.api.updates = [dmUpdate(1), dmUpdate(1)];
      await f.channel.pollOnce();
      await f.channel.drain();
      expect(f.received).toHaveLength(1);
      const reopened = new TelegramChannel({
        api: f.api, store: f.store, operator: "local", botId: "999",
        allowedUsers: ["42"], log: () => {},
        handlers: { receive: async (m) => { f.received.push(m); }, approve: async () => {} },
      });
      f.api.updates = [dmUpdate(1)];
      expect(await reopened.pollOnce()).toBe(0);
      await reopened.drain();
      expect(f.received).toHaveLength(1);
    } finally { f.close(); }
  });

  it("usuário ou chat fora da allowlist não chega ao host", async () => {
    const f = fixture({ allowedChats: ["42"] });
    try {
      f.api.updates = [dmUpdate(1, 43), {
        update_id: 2,
        message: { message_id: 5, from: { id: 42, is_bot: false },
          chat: { id: -1001, type: "supergroup" }, text: "@vectora_bot oi",
          entities: [{ type: "mention", offset: 0, length: 12 }] },
      }];
      await f.channel.pollOnce();
      await f.channel.drain();
      expect(f.received).toHaveLength(0);
    } finally { f.close(); }
  });

  it("não espera o turno inline e serializa por sessão", async () => {
    const f = fixture();
    try {
      let release!: () => void;
      const gate = new Promise<void>((resolve) => { release = resolve; });
      const order: string[] = [];
      f.channel.attach({
        receive: async (message) => {
          order.push(`start:${message.text}`);
          if (message.text === "lento") await gate;
          order.push(`end:${message.text}`);
        },
        approve: async () => {},
      });
      f.api.updates = [dmUpdate(1, 42, "lento", 1), dmUpdate(2, 42, "depois", 2)];
      await f.channel.pollOnce(); // retorna mesmo com o turno preso
      await new Promise((resolve) => setTimeout(resolve, 10));
      expect(order).toEqual(["start:lento"]);
      release();
      await f.channel.drain();
      expect(order).toEqual(["start:lento", "end:lento", "start:depois", "end:depois"]);
    } finally { f.close(); }
  });
});

describe("inbox durável", () => {
  it("falha do host mantém o update na inbox e replay entrega após restart", async () => {
    const f = fixture();
    try {
      let attempts = 0;
      f.channel.attach({
        receive: async () => { attempts++; throw new Error("host indisponível"); },
        approve: async () => {},
      });
      f.api.updates = [dmUpdate(1)];
      expect(await f.channel.pollOnce()).toBe(1);
      await f.channel.drain();
      expect(attempts).toBe(1);
      // Offset avançou, mas o evento sobrevive na inbox.
      const reopened = new TelegramChannel({
        api: f.api, store: f.store, operator: "local", botId: "999",
        allowedUsers: ["42"], log: () => {},
        handlers: { receive: async (m) => { f.received.push(m); }, approve: async () => {} },
      });
      f.api.updates = [];
      await reopened.pollOnce();
      await reopened.drain();
      expect(f.received).toEqual([{ ...identity, id: "42:1", text: "olá" }]);
      expect(f.api.offsets.at(-1)).toBe(2);
      // Concluído sai da inbox: novo replay não reexecuta.
      await reopened.pollOnce();
      await reopened.drain();
      expect(f.received).toHaveLength(1);
    } finally { f.close(); }
  });
});

describe("entrega", () => {
  it("deliveryId repetido não duplica chunks já enviados", async () => {
    const f = fixture();
    try {
      const text = "x".repeat(9_000);
      await f.channel.send(identity, text, "turn-1");
      const firstCount = f.api.sent.length;
      expect(firstCount).toBeGreaterThan(1);
      for (const params of f.api.sent) expect(params.text.length).toBeLessThanOrEqual(4096);
      await f.channel.send(identity, text, "turn-1");
      expect(f.api.sent).toHaveLength(firstCount);
      await f.channel.send(identity, "outra", "turn-2");
      expect(f.api.sent).toHaveLength(firstCount + 1);
    } finally { f.close(); }
  });

  it("responde com reply à última mensagem e placement de tópico", async () => {
    const f = fixture();
    try {
      f.api.updates = [dmUpdate(1, 42, "oi", 55)];
      await f.channel.pollOnce();
      await f.channel.drain();
      await f.channel.send(identity, "resposta", "turn-1");
      expect(f.api.sent.at(-1)?.reply_parameters).toMatchObject({ message_id: 55 });
      await f.channel.send({ ...identity, thread: "-1001:t77" }, "no tópico");
      expect(f.api.sent.at(-1)).toMatchObject({ chat_id: -1001, message_thread_id: 77 });
    } finally { f.close(); }
  });
});

describe("aprovação por botão", () => {
  async function requestApproval(f: ReturnType<typeof fixture>) {
    await f.channel.requestApproval(identity, "t1", request, { text: "lembrete" });
    const keyboard = f.api.sent.at(-1)?.reply_markup?.inline_keyboard[0] ?? [];
    expect(keyboard).toHaveLength(2);
    for (const button of keyboard)
      expect(Buffer.byteLength(button.callback_data)).toBeLessThanOrEqual(64);
    expect(f.api.sent.at(-1)?.text).toContain("note.save");
    return keyboard[0]!.callback_data;
  }

  it("token válido aprova na mesma sessão, uma única vez", async () => {
    const f = fixture();
    try {
      const data = await requestApproval(f);
      f.api.updates = [callbackUpdate(10, data)];
      await f.channel.pollOnce();
      await f.channel.drain();
      expect(f.approvals).toEqual([{ ...identity, turnId: "t1", bindingDigest: "digest-1", approved: true }]);
      expect(f.api.edited.at(-1)?.text).toContain("Aprovado");
      f.api.updates = [callbackUpdate(11, data)];
      await f.channel.pollOnce();
      await f.channel.drain();
      expect(f.approvals).toHaveLength(1);
      expect(f.api.answers.at(-1)?.text).toMatch(/já resolvida/);
    } finally { f.close(); }
  });

  it("outro usuário não consome o token do dono", async () => {
    const f = fixture();
    try {
      const data = await requestApproval(f);
      f.api.updates = [callbackUpdate(10, data, 43)];
      await f.channel.pollOnce();
      await f.channel.drain();
      expect(f.approvals).toHaveLength(0);
      f.api.updates = [callbackUpdate(11, data, 42)];
      await f.channel.pollOnce();
      await f.channel.drain();
      expect(f.approvals).toHaveLength(1);
    } finally { f.close(); }
  });

  it("token expirado é recusado", async () => {
    let now = 1_000_000;
    const f = fixture({ now: () => now });
    try {
      const data = await requestApproval(f);
      now += 300_001;
      f.api.updates = [callbackUpdate(10, data)];
      await f.channel.pollOnce();
      await f.channel.drain();
      expect(f.approvals).toHaveLength(0);
      expect(f.api.answers.at(-1)?.text).toMatch(/expirada/);
    } finally { f.close(); }
  });

  it("recusa pelo botão nega na mesma sessão", async () => {
    const f = fixture();
    try {
      await f.channel.requestApproval(identity, "t1", request, { text: "x" });
      const decline = f.api.sent.at(-1)!.reply_markup!.inline_keyboard[0]![1]!.callback_data;
      f.api.updates = [callbackUpdate(10, decline)];
      await f.channel.pollOnce();
      await f.channel.drain();
      expect(f.approvals[0]?.approved).toBe(false);
    } finally { f.close(); }
  });
});

describe("aprovação sem truncamento e sem grupo qualquer", () => {
  it("argumentos longos vão inteiros em chunks, botões só no último", async () => {
    const f = fixture();
    try {
      const tail = "FIM-DOS-ARGUMENTOS";
      await f.channel.requestApproval(identity, "t1", request, { text: "x".repeat(7_000) + tail });
      expect(f.api.sent.length).toBeGreaterThan(1);
      const joined = f.api.sent.map((m) => m.text).join("");
      expect(joined).toContain(tail);
      for (const [index, message] of f.api.sent.entries()) {
        expect(message.text.length).toBeLessThanOrEqual(4096);
        if (index < f.api.sent.length - 1) expect(message.reply_markup).toBeUndefined();
      }
      expect(f.api.sent.at(-1)?.reply_markup?.inline_keyboard[0]).toHaveLength(2);
    } finally { f.close(); }
  });

  it("grupo sem allowlist de chats recebe detalhe na DM de quem pediu", async () => {
    const f = fixture();
    try {
      const groupIdentity = { ...identity, thread: "-1001:dm" };
      await f.channel.requestApproval(groupIdentity, "t1", request, { text: "segredo" });
      expect(f.api.sent.every((m) => m.chat_id === 42)).toBe(true);
      const data = f.api.sent.at(-1)!.reply_markup!.inline_keyboard[0]![0]!.callback_data;
      f.api.updates = [callbackUpdate(10, data)];
      await f.channel.pollOnce();
      await f.channel.drain();
      expect(f.approvals).toHaveLength(1);
    } finally { f.close(); }
  });

  it("grupo explicitamente autorizado recebe a aprovação no grupo", async () => {
    const f = fixture({ allowedChats: ["-1001"] });
    try {
      await f.channel.requestApproval({ ...identity, thread: "-1001:dm" }, "t1", request, { text: "x" });
      expect(f.api.sent.at(-1)?.chat_id).toBe(-1001);
    } finally { f.close(); }
  });

  it("falha do host consome o token, sem voltar a valer", async () => {
    const f = fixture();
    try {
      let attempts = 0;
      f.channel.attach({
        receive: async () => {},
        approve: async () => { attempts++; throw new Error("host caiu"); },
      });
      await f.channel.requestApproval(identity, "t1", request, { text: "x" });
      const data = f.api.sent.at(-1)!.reply_markup!.inline_keyboard[0]![0]!.callback_data;
      f.api.updates = [callbackUpdate(10, data)];
      await f.channel.pollOnce();
      await f.channel.drain();
      f.api.updates = [callbackUpdate(11, data)];
      await f.channel.pollOnce();
      await f.channel.drain();
      expect(attempts).toBe(1);
      expect(f.api.answers.at(-1)?.text).toMatch(/já resolvida/);
    } finally { f.close(); }
  });

  it("callback na DM é autorizado pelo token e usuário mesmo com allowedChats restrito", async () => {
    const f = fixture({ allowedChats: ["-2002"] });
    try {
      await f.channel.requestApproval({ ...identity, thread: "-1001:dm" }, "t1", request, { text: "segredo" });
      expect(f.api.sent.every((m) => m.chat_id === 42)).toBe(true);
      const data = f.api.sent.at(-1)!.reply_markup!.inline_keyboard[0]![0]!.callback_data;
      f.api.updates = [callbackUpdate(10, data)];
      await f.channel.pollOnce();
      await f.channel.drain();
      expect(f.approvals).toHaveLength(1);
      expect(f.approvals[0]).toMatchObject({ approved: true, turnId: "t1" });
    } finally { f.close(); }
  });
  it("resume respeita a allowlist atual", () => {
    const f = fixture({ allowedChats: ["42"] });
    try {
      expect(f.channel.isAuthorizedIdentity(identity)).toBe(true);
      expect(f.channel.isAuthorizedIdentity({ ...identity, user: "43" })).toBe(false);
      expect(f.channel.isAuthorizedIdentity({ ...identity, thread: "-1001:dm" })).toBe(false);
    } finally { f.close(); }
  });
});

describe("configuração e sessões", () => {
  const env = {
    VECTORA_ENGINE_MODEL: "modelo",
    VECTORA_ENGINE_BASE_URL: "https://example.com/v1",
    VECTORA_TELEGRAM_BOT_TOKEN: "123456:segredo-de-teste-0000000000",
    VECTORA_TELEGRAM_ALLOWED_USERS: "42, 43",
    VECTORA_TELEGRAM_ALLOWED_CHATS: "-1001,42",
  };
  it("parseia token e allowlists", () => {
    const config = parseTelegramConfig(env);
    expect(config.VECTORA_TELEGRAM_ALLOWED_USERS).toEqual(["42", "43"]);
    expect(config.VECTORA_TELEGRAM_ALLOWED_CHATS).toEqual(["-1001", "42"]);
    expect(config.VECTORA_BOT_OPERATOR).toBe("local");
  });
  it("recusa allowlist vazia/inválida e token malformado sem vazar valor", () => {
    expect(() => parseTelegramConfig({ ...env, VECTORA_TELEGRAM_ALLOWED_USERS: "abc" })).toThrow(/ALLOWED_USERS/);
    expect(() => parseTelegramConfig({ ...env, VECTORA_TELEGRAM_ALLOWED_USERS: "" })).toThrow(/ALLOWED_USERS/);
    const error = (() => { try { parseTelegramConfig({ ...env, VECTORA_TELEGRAM_BOT_TOKEN: "x" }); } catch (e) { return e; } })();
    expect((error as Error).message).toMatch(/BOT_TOKEN/);
  });
  it("listIdentities filtra canal e operador para resume", () => {
    const f = fixture();
    try {
      f.store.claimMessage({ ...identity, id: "42:1", text: "oi" });
      f.store.claimMessage({ channel: "cli", operator: "local", user: "ana", thread: "default", id: "1", text: "oi" });
      expect(f.store.listIdentities({ channel: "telegram", operator: "local" })).toEqual([identity]);
      expect(f.store.listIdentities()).toHaveLength(2);
    } finally { f.close(); }
  });
});
