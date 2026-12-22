import { describe, expect, it } from "vitest";
import { parseTelegramUpdate, telegramPlacement } from "./telegram-updates.js";

const ctx = { botId: "999", botUsername: "vectora_bot" };
const dm = (over: object = {}) => ({
  update_id: 1,
  message: {
    message_id: 10,
    from: { id: 42, is_bot: false, first_name: "Ana" },
    chat: { id: 42, type: "private" },
    text: "olá",
    ...over,
  },
});
const group = (over: object = {}) => ({
  update_id: 2,
  message: {
    message_id: 20,
    from: { id: 42, is_bot: false },
    chat: { id: -1001, type: "supergroup" },
    text: "oi pessoal",
    ...over,
  },
});

describe("parseTelegramUpdate", () => {
  it("aceita DM e monta thread dm", () => {
    const event = parseTelegramUpdate(dm(), ctx);
    expect(event).toMatchObject({
      type: "message",
      message: { chatId: "42", userId: "42", text: "olá", threadKey: "dm", isDirect: true },
    });
  });

  it("ignora /start, bot, sem texto e update malformado", () => {
    expect(parseTelegramUpdate(dm({ text: "/start abc" }), ctx)?.type).toBe("ignored");
    expect(parseTelegramUpdate(dm({ from: { id: 7, is_bot: true } }), ctx)?.type).toBe("ignored");
    expect(parseTelegramUpdate(dm({ text: undefined, photo: [{}] }), ctx)?.type).toBe("ignored");
    expect(parseTelegramUpdate(null, ctx)).toBeNull();
    expect(parseTelegramUpdate({ message: {} }, ctx)).toBeNull();
    expect(parseTelegramUpdate({ update_id: 9, edited_message: {} }, ctx)).toMatchObject({ type: "ignored" });
  });

  it("aceita legenda como texto", () => {
    const event = parseTelegramUpdate(dm({ text: undefined, caption: "veja isto" }), ctx);
    expect(event).toMatchObject({ type: "message", message: { text: "veja isto" } });
  });

  it("em grupo só entra com menção (entity) e remove a menção", () => {
    expect(parseTelegramUpdate(group(), ctx)?.type).toBe("ignored");
    const text = "@vectora_bot resume aí";
    const event = parseTelegramUpdate(group({
      text, entities: [{ type: "mention", offset: 0, length: 12 }],
    }), ctx);
    expect(event).toMatchObject({ type: "message", message: { text: "resume aí", threadKey: "20" } });
  });

  it("em grupo entra com reply ao bot e herda a thread conhecida", () => {
    const event = parseTelegramUpdate(group({
      text: "e depois?",
      reply_to_message: { message_id: 15, from: { id: 999, is_bot: true }, chat: { id: -1001, type: "supergroup" } },
    }), { ...ctx, threadOf: () => "20" });
    expect(event).toMatchObject({ type: "message", message: { threadKey: "20" } });
    const replyToOther = parseTelegramUpdate(group({
      text: "concordo",
      reply_to_message: { message_id: 15, from: { id: 43, is_bot: false }, chat: { id: -1001, type: "supergroup" } },
    }), ctx);
    expect(replyToOther?.type).toBe("ignored");
  });

  it("tópico de fórum vira thread t<id>", () => {
    const event = parseTelegramUpdate(group({
      text: "@vectora_bot oi",
      chat: { id: -1001, type: "supergroup", is_forum: true },
      message_thread_id: 77,
      is_topic_message: true,
      entities: [{ type: "mention", offset: 0, length: 12 }],
    }), ctx);
    expect(event).toMatchObject({ type: "message", message: { threadKey: "t77" } });
    expect(telegramPlacement("-1001:t77")).toEqual({ chatId: "-1001", messageThreadId: 77 });
    expect(telegramPlacement("42:dm")).toEqual({ chatId: "42" });
    expect(telegramPlacement("-1001:20")).toEqual({ chatId: "-1001" });
  });

  it("parseia callback de aprovação e ignora prefixo desconhecido", () => {
    const callback = (data: string) => ({
      update_id: 3,
      callback_query: {
        id: "cb1", from: { id: 42, is_bot: false }, data,
        message: { message_id: 30, chat: { id: 42, type: "private" } },
      },
    });
    expect(parseTelegramUpdate(callback("a:tok123"), ctx)).toMatchObject({
      type: "callback",
      callback: { decision: "accept", token: "tok123", userId: "42", chatId: "42", threadKey: "dm" },
    });
    expect(parseTelegramUpdate(callback("d:tok123"), ctx)).toMatchObject({
      type: "callback", callback: { decision: "decline" },
    });
    expect(parseTelegramUpdate(callback("x:tok123"), ctx)?.type).toBe("ignored");
    expect(parseTelegramUpdate(callback("a:"), ctx)?.type).toBe("ignored");
  });
});
