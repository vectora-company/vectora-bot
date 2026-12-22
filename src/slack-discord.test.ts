import { afterEach, describe, expect, it, vi } from "vitest";
import { DiscordChannel, type DiscordSocket } from "./discord-channel.js";
import { SessionStore } from "./session-store.js";
import { SlackChannel, type SlackSocket } from "./slack-channel.js";

const stores: SessionStore[] = [];
afterEach(() => stores.splice(0).forEach((store) => store.close()));
function store() {
  const value = new SessionStore(":memory:");
  stores.push(value);
  return value;
}

describe("Slack Socket Mode channel", () => {
  it("acks envelopes, deduplicates, preserves threads and approves by button", async () => {
    const calls: { url: string; body: Record<string, unknown> }[] = [];
    const fetchMock = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      calls.push({ url: String(url), body });
      if (String(url).endsWith("auth.test")) return Response.json({ ok: true, user_id: "UBOT" });
      if (String(url).endsWith("apps.connections.open")) return Response.json({ ok: true, url: "wss://slack.test/socket" });
      if (String(url).endsWith("conversations.open")) return Response.json({ ok: true, channel: { id: "D1" } });
      return Response.json({ ok: true, ts: "123.456" });
    });
    const channel = new SlackChannel({
      store: store(), operator: "local", appToken: "xapp-test", botToken: "xoxb-test",
      allowedUsers: ["U1"], allowedChannels: ["C1"],
      fetch: fetchMock as unknown as typeof fetch,
    });
    const receive = vi.fn(async (_message: unknown) => {});
    const approve = vi.fn(async (_answer: unknown) => {});
    channel.attach({ receive, approve });
    const sent: string[] = [];
    const socket: SlackSocket = {
      send: (data) => sent.push(data),
      close: vi.fn(),
      addEventListener: vi.fn(),
    };
    const frame = {
      envelope_id: "env-1", type: "events_api",
      payload: { event_id: "Ev1", authorizations: [{ user_id: "UBOT" }], event: {
        type: "app_mention", user: "U1", channel: "C1", channel_type: "channel",
        ts: "100.1", thread_ts: "99.1", text: "<@UBOT> olá",
      } },
    };
    channel.handleFrame(socket, JSON.stringify(frame));
    channel.handleFrame(socket, JSON.stringify(frame));
    await channel.drain();
    expect(sent).toHaveLength(2);
    expect(receive).toHaveBeenCalledTimes(1);
    expect(receive.mock.calls[0]?.[0]).toMatchObject({ thread: "C1:99.1", text: "olá" });

    const identity = { channel: "slack", operator: "local", user: "U1", thread: "C1:99.1" };
    await channel.requestApproval(identity, "turn-1",
      { tool_name: "note.save", binding_digest: "digest" } as never, { text: "x" });
    const post = calls.filter((call) => call.url.endsWith("chat.postMessage")).at(-1);
    const blocks = post?.body.blocks as Array<{ elements?: Array<{ value?: string }> }>;
    const value = blocks[1]?.elements?.[0]?.value;
    expect(value).toMatch(/^accept:/);
    channel.handleFrame(socket, JSON.stringify({
      envelope_id: "env-2", type: "interactive",
      payload: { type: "block_actions", user: { id: "U1" }, channel: { id: "C1" },
        actions: [{ value }] },
    }));
    await channel.drain();
    expect(approve).toHaveBeenCalledWith(expect.objectContaining({ approved: true, turnId: "turn-1" }));
  });
});

describe("Discord Gateway channel", () => {
  it("identifies, heartbeats, deduplicates mentions and approves by component", async () => {
    const calls: { url: string; body: Record<string, unknown> }[] = [];
    const fetchMock = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(url), body: JSON.parse(String(init?.body ?? "{}")) });
      if (String(url).endsWith("/gateway/bot")) return Response.json({ url: "wss://discord.test/gateway" });
      if (String(url).includes("/callback")) return new Response(null, { status: 204 });
      return Response.json({ id: "m1" });
    });
    let messageListener: ((event: { data: unknown }) => void) | undefined;
    let closeListener: ((event: { code?: number }) => void) | undefined;
    const sent: string[] = [];
    const socket: DiscordSocket = {
      send: (data) => sent.push(data),
      close: (code) => closeListener?.({ code }),
      addEventListener(type, listener) {
        if (type === "message") messageListener = listener as typeof messageListener;
        if (type === "close") closeListener = listener as typeof closeListener;
      },
    };
    const channel = new DiscordChannel({
      store: store(), operator: "local", botToken: "discord-token",
      allowedUsers: ["42"], allowedChannels: ["100"], allowedGuilds: ["200"],
      fetch: fetchMock as unknown as typeof fetch,
      socketFactory: () => socket,
      random: () => 0,
    });
    const receive = vi.fn(async (_message: unknown) => {});
    const approve = vi.fn(async (_answer: unknown) => {});
    channel.attach({ receive, approve });
    const controller = new AbortController();
    const running = channel.connectOnce(controller.signal);
    await vi.waitFor(() => expect(messageListener).toBeTruthy());
    const emit = (frame: unknown) => messageListener?.({ data: JSON.stringify(frame) });
    emit({ op: 10, d: { heartbeat_interval: 1000 } });
    expect(sent.some((frame) => JSON.parse(frame).op === 2)).toBe(true);
    emit({ op: 0, t: "READY", s: 1, d: {
      session_id: "session", resume_gateway_url: "wss://discord.test/resume",
      user: { id: "999" },
    } });
    const message = { op: 0, t: "MESSAGE_CREATE", s: 2, d: {
      id: "m-1", channel_id: "100", guild_id: "200",
      author: { id: "42", bot: false }, content: "<@999> olá",
      mentions: [{ id: "999" }],
    } };
    emit(message);
    emit(message);
    await channel.drain();
    expect(receive).toHaveBeenCalledTimes(1);
    expect(receive.mock.calls[0]?.[0]).toMatchObject({ thread: "100:200", text: "olá" });

    const identity = { channel: "discord", operator: "local", user: "42", thread: "100:200" };
    await channel.requestApproval(identity, "turn-1",
      { tool_name: "note.save", binding_digest: "digest" } as never, { text: "x" });
    const post = calls.filter((call) => call.url.includes("/channels/100/messages")).at(-1);
    const components = post?.body.components as Array<{ components: Array<{ custom_id: string }> }>;
    const customId = components[0]?.components[0]?.custom_id;
    expect(customId).toMatch(/^vectora:accept:/);
    emit({ op: 0, t: "INTERACTION_CREATE", s: 3, d: {
      id: "i-1", token: "interaction-token",
      member: { user: { id: "42" } }, data: { custom_id: customId },
    } });
    await channel.drain();
    expect(approve).toHaveBeenCalledWith(expect.objectContaining({ approved: true, turnId: "turn-1" }));
    controller.abort();
    await running;
  });
});

describe("Slack durabilidade", () => {
  it("ack só depois de persistir e chunk de aprovação até 3000", async () => {
    const calls: { url: string; body: Record<string, unknown> }[] = [];
    const fetchMock = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      calls.push({ url: String(url), body });
      return Response.json({ ok: true, ts: "1.2", channel: { id: "D1" } });
    });
    const s = store();
    const channel = new SlackChannel({
      store: s, operator: "local", appToken: "xapp-test", botToken: "xoxb-test",
      allowedUsers: ["U1"], fetch: fetchMock as unknown as typeof fetch,
    });
    channel.attach({ receive: async () => {}, approve: async () => {} });
    const sent: string[] = [];
    const socket: SlackSocket = { send: (data) => sent.push(data), close: vi.fn(), addEventListener: vi.fn() };
    const frame = JSON.stringify({
      envelope_id: "env-x", type: "events_api",
      payload: { event_id: "EvX", event: { type: "message", user: "U1", channel: "D1",
        channel_type: "im", ts: "1.1", text: "olá" } },
    });
    s.db.exec("DROP TABLE slack_seen");
    expect(() => channel.handleFrame(socket, frame)).toThrow();
    expect(sent).toEqual([]); // sem ack: Slack reentrega
    const identity = { channel: "slack", operator: "local", user: "U1", thread: "D1:1.1" };
    await channel.requestApproval(identity, "turn-1",
      { tool_name: "note.save", binding_digest: "digest" } as never, { text: "x".repeat(9_000) });
    for (const call of calls.filter((c) => c.url.endsWith("chat.postMessage"))) {
      expect(String(call.body.text).length).toBeLessThanOrEqual(3000);
      const blocks = call.body.blocks as Array<{ text?: { text?: string } }> | undefined;
      if (blocks?.[0]?.text?.text) expect(blocks[0].text.text.length).toBeLessThanOrEqual(3000);
    }
    await channel.drain();
  });
});
