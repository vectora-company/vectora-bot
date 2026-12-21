import { describe, expect, it } from "vitest";
import { HttpTelegramApi, TelegramApiError } from "./telegram-api.js";

const TOKEN = "123456:segredo-de-teste-0000000000";

function fakeFetch(responses: { status?: number; body: unknown }[]) {
  const calls: { url: string; body: Record<string, unknown> }[] = [];
  const fetchFn = (async (url: string, init: { body: string }) => {
    calls.push({ url, body: JSON.parse(init.body) as Record<string, unknown> });
    const next = responses.shift() ?? { body: { ok: true, result: true } };
    return new Response(JSON.stringify(next.body), { status: next.status ?? 200 });
  }) as typeof fetch;
  return { calls, fetchFn };
}

describe("HttpTelegramApi", () => {
  it("getMe e getUpdates montam método e parâmetros", async () => {
    const { calls, fetchFn } = fakeFetch([
      { body: { ok: true, result: { id: 999, is_bot: true, username: "vectora_bot" } } },
      { body: { ok: true, result: [{ update_id: 5 }] } },
    ]);
    const api = new HttpTelegramApi(TOKEN, { fetchFn });
    expect((await api.getMe()).username).toBe("vectora_bot");
    expect(await api.getUpdates(6, 25)).toEqual([{ update_id: 5 }]);
    expect(calls[0]?.url).toBe(`https://api.telegram.org/bot${TOKEN}/getMe`);
    expect(calls[1]?.body).toMatchObject({ offset: 6, timeout: 25, allowed_updates: ["message", "callback_query"] });
  });

  it("429 respeita retry_after e tenta de novo", async () => {
    const waits: number[] = [];
    const { calls, fetchFn } = fakeFetch([
      { status: 429, body: { ok: false, error_code: 429, description: "Too Many Requests", parameters: { retry_after: 2 } } },
      { body: { ok: true, result: { message_id: 1, chat: { id: 42 } } } },
    ]);
    const api = new HttpTelegramApi(TOKEN, { fetchFn, sleep: async (ms) => { waits.push(ms); } });
    expect((await api.sendMessage({ chat_id: 42, text: "oi" })).message_id).toBe(1);
    expect(waits).toEqual([2000]);
    expect(calls).toHaveLength(2);
  });

  it("401 não retenta e o erro não vaza o token", async () => {
    const { calls, fetchFn } = fakeFetch([
      { status: 401, body: { ok: false, error_code: 401, description: "Unauthorized" } },
    ]);
    const api = new HttpTelegramApi(TOKEN, { fetchFn, sleep: async () => {} });
    const error = await api.getMe().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(TelegramApiError);
    expect((error as TelegramApiError).code).toBe(401);
    expect((error as Error).message).not.toContain(TOKEN);
    expect(calls).toHaveLength(1);
  });

  it("falha de rede vira erro sem URL nem token", async () => {
    const fetchFn = (async () => { throw new Error(`fetch failed ${TOKEN}`); }) as unknown as typeof fetch;
    const api = new HttpTelegramApi(TOKEN, { fetchFn });
    const error = await api.getMe().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(TelegramApiError);
    expect((error as Error).message).not.toContain(TOKEN);
  });

  it("edit/remove/react/answer chamam os métodos certos", async () => {
    const { calls, fetchFn } = fakeFetch([]);
    const api = new HttpTelegramApi(TOKEN, { fetchFn });
    await api.editMessageText({ chat_id: 42, message_id: 1, text: "novo" });
    await api.deleteMessage(42, 1);
    await api.setMessageReaction(42, 1, "👀");
    await api.setMessageReaction(42, 1, null);
    await api.answerCallbackQuery("cb1", "ok");
    expect(calls.map((c) => c.url.split("/").at(-1))).toEqual([
      "editMessageText", "deleteMessage", "setMessageReaction", "setMessageReaction", "answerCallbackQuery",
    ]);
    expect(calls[2]?.body).toMatchObject({ reaction: [{ type: "emoji", emoji: "👀" }] });
    expect(calls[3]?.body).toMatchObject({ reaction: [] });
  });
});
