import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { ChatEvent, ChatRequest } from "@vectora-ai/engine";
import type { ChannelAdapter, ChannelIdentity } from "./channel.js";
import { loadHostEngine, type HostEngine } from "./engine-loader.js";
import { HostRuntime, turnBudgetFromEnv } from "./host-runtime.js";
import { SessionStore } from "./session-store.js";

const who: ChannelIdentity = { operator: "op", channel: "memory", user: "alice", thread: "one" };
function fixture() {
  const dir = mkdtempSync(join(tmpdir(), "bot-host-"));
  const path = join(dir, "operator.sqlite");
  const store = new SessionStore(path);
  return { path, store, close() { store.close(); rmSync(dir, { recursive: true, force: true }); } };
}

describe("sessões locais", () => {
  it("isola operadores, usuários e threads, deduplica e bloqueia concorrência", () => {
    const f = fixture();
    try {
      const first = f.store.claimMessage({ ...who, id: "m1", text: "olá" });
      expect(first.lease).toBeTruthy();
      expect(() => f.store.claimMessage({ ...who, id: "m1", text: "alterado" })).toThrow(/reutilizado/);
      expect(f.store.claimMessage({ ...who, id: "m1", text: "olá" }).lease).toBeUndefined();
      expect(f.store.claimMessage({ ...who, id: "m2", text: "outro" }).turn.status).toBe("queued");
      expect(f.store.getTurn(JSON.stringify(["op", "memory", "bob", "one"]), first.turn.id)).toBeNull();
      f.store.release(first.session, first.lease!);
      expect(f.store.recover(who).map((t) => t.id)).toEqual([first.turn.id]);
      f.store.cancelRecovery(who, first.turn.id);
      expect(f.store.claimQueued(first.session)?.turn.status).toBe("running");
    } finally { f.close(); }
  });
  it("limita mensagens novas sem impedir a deduplicação", () => {
    const f = fixture();
    try {
      f.store.claimMessage({ ...who, id: "one", text: "a" }, 1);
      expect(f.store.claimMessage({ ...who, id: "one", text: "a" }, 1).lease).toBeUndefined();
      expect(() => f.store.claimMessage({ ...who, id: "two", text: "b" }, 1)).toThrow(/Limite/);
    } finally { f.close(); }
  });
  it("aplica o orçamento diário de turnos por sessão", () => {
    const f = fixture();
    try {
      f.store.claimMessage({ ...who, id: "one", text: "a" }, 30, 1);
      expect(f.store.claimMessage({ ...who, id: "one", text: "a" }, 30, 1).lease).toBeUndefined();
      expect(() => f.store.claimMessage({ ...who, id: "two", text: "b" }, 30, 1))
        .toThrow(/Orçamento diário/);
      expect(turnBudgetFromEnv({})).toEqual({});
      expect(turnBudgetFromEnv({ VECTORA_BOT_TURNS_PER_DAY: "50" })).toEqual({ turnsPerDay: 50 });
      expect(() => turnBudgetFromEnv({ VECTORA_BOT_TURNS_PER_DAY: "0" })).toThrow();
    } finally { f.close(); }
  });
  it("varredura temporal entrega a outbox sem mensagem nova", async () => {
    const f = fixture();
    try {
      const claim = f.store.claimMessage({ ...who, id: "m1", text: "olá" });
      f.store.save(claim.session, claim.lease!, claim.turn.id, "cancelled", null, "resposta pendente");
      f.store.release(claim.session, claim.lease!);
      const sent: string[] = [];
      const engine = { toolContractVersion: () => 1 } as unknown as HostEngine;
      const channel: ChannelAdapter = {
        async send(_who, text) { sent.push(text); },
        async requestApproval() {},
      };
      const runtime = new HostRuntime(engine, f.store, channel,
        { operator: "op", baseUrl: "http://localhost/v1", model: "test" });
      expect(await runtime.sweep()).toEqual({ identities: 1, failures: 0 });
      expect(sent).toEqual(["resposta pendente"]);
      expect(f.store.outbox(claim.session)).toEqual([]);
      const stop = runtime.startSweep(60_000);
      stop();
      expect(() => runtime.startSweep(10)).toThrow();
    } finally { f.close(); }
  });
  it("varredura não entrega outbox de outro canal nem de usuário removido", async () => {
    const f = fixture();
    try {
      const mine = { ...who, channel: "telegram", user: "alice", thread: "1:main" };
      const otherChannel = { ...who, channel: "slack", user: "alice", thread: "C1:1" };
      const removed = { ...who, channel: "telegram", user: "mallory", thread: "2:main" };
      for (const [identity, id] of [[mine, "a"], [otherChannel, "b"], [removed, "c"]] as const) {
        const claim = f.store.claimMessage({ ...identity, id, text: "olá" });
        f.store.save(claim.session, claim.lease!, claim.turn.id, "cancelled", null, `resposta ${id}`);
        f.store.release(claim.session, claim.lease!);
      }
      const sent: string[] = [];
      const engine = { toolContractVersion: () => 1 } as unknown as HostEngine;
      const channel: ChannelAdapter = {
        async send(_who, text) { sent.push(text); },
        async requestApproval() {},
      };
      const runtime = new HostRuntime(engine, f.store, channel, {
        operator: "op", baseUrl: "http://localhost/v1", model: "test",
        channelName: "telegram",
        authorizeIdentity: (identity) => identity.user === "alice",
      });
      expect(await runtime.sweep()).toEqual({ identities: 1, failures: 0 });
      expect(sent).toEqual(["resposta a"]);
    } finally { f.close(); }
  });
  it("aplica tetos por usuário, canal e operador além da sessão", () => {
    const f = fixture();
    try {
      const limits = { turnsPerDayPerUser: 1, turnsPerDayPerChannel: 2, turnsPerDayPerOperator: 2 };
      f.store.claimMessage({ ...who, id: "one", text: "a" }, 30, 0, limits);
      // Outra thread do mesmo usuário não fura o teto por usuário.
      expect(() => f.store.claimMessage(
        { ...who, thread: "two", id: "two", text: "b" }, 30, 0, limits)).toThrow(/usuário/);
      f.store.claimMessage({ ...who, user: "bob", id: "three", text: "c" }, 30, 0, limits);
      // Terceiro usuário estoura canal e operador.
      expect(() => f.store.claimMessage(
        { ...who, user: "carol", id: "four", text: "d" }, 30, 0, limits)).toThrow(/canal|operador/);
      expect(turnBudgetFromEnv({ VECTORA_BOT_TURNS_PER_DAY_PER_OPERATOR: "9" }))
        .toEqual({ scopeLimits: { turnsPerDayPerOperator: 9 } });
      expect(() => turnBudgetFromEnv({ VECTORA_BOT_TURNS_PER_DAY_PER_CHANNEL: "x" })).toThrow();
    } finally { f.close(); }
  });
  it("pump isola falha da outbox e mutex evita entrega duplicada", async () => {
    const f = fixture();
    try {
      const claim = f.store.claimMessage({ ...who, id: "m1", text: "olá" });
      f.store.enqueueOutbox(claim.session, "bad", "falha");
      f.store.enqueueOutbox(claim.session, "good", "entrega");
      f.store.release(claim.session, claim.lease!);
      f.store.db.prepare("UPDATE host_turns SET status='cancelled' WHERE id=?").run(claim.turn.id);
      const sent: string[] = [];
      const engine = { toolContractVersion: () => 1 } as unknown as HostEngine;
      const channel: ChannelAdapter = {
        async send(_who, text) {
          await new Promise((resolve) => setTimeout(resolve, 5));
          if (text === "falha") throw new Error("canal caiu");
          sent.push(text);
        },
        async requestApproval() {},
      };
      const runtime = new HostRuntime(engine, f.store, channel,
        { operator: "op", baseUrl: "http://localhost/v1", model: "test" });
      const results = await Promise.allSettled([runtime.sweep(), runtime.sweep()]);
      expect(sent).toEqual(["entrega"]);
      expect(results.some((r) => r.status === "fulfilled")).toBe(true);
      expect(f.store.outbox(claim.session).map((item) => item.turn_id)).toEqual(["bad"]);
    } finally { f.close(); }
  });
  it("sweep recupera turno expirado sem efeito incerto, avisa e destrava a sessão", async () => {
    const f = fixture();
    try {
      const claim = f.store.claimMessage({ ...who, id: "m1", text: "olá" });
      // Lease expirado com turno running (processo morreu no meio).
      f.store.db.prepare("UPDATE host_sessions SET expires=0 WHERE id=?").run(claim.session);
      const sent: string[] = [];
      const engine = { toolContractVersion: () => 1 } as unknown as HostEngine;
      const channel: ChannelAdapter = {
        async send(_who, text) { sent.push(text); },
        async requestApproval() {},
      };
      const runtime = new HostRuntime(engine, f.store, channel,
        { operator: "op", baseUrl: "http://localhost/v1", model: "test" });
      expect(await runtime.sweep()).toEqual({ identities: 1, failures: 0 });
      expect(f.store.getTurn(claim.session, claim.turn.id)?.status).toBe("cancelled");
      expect(sent).toHaveLength(1);
      expect(sent[0]).toMatch(/interrompido e cancelado/);
      // Sessão destravada: próxima mensagem é reivindicável.
      const next = f.store.claimMessage({ ...who, id: "m2", text: "de novo" });
      expect(next.lease).toBeTruthy();
    } finally { f.close(); }
  });
  it("recusa efeitos com lease liberado", () => {
    const f = fixture();
    try {
      const c = f.store.claimMessage({ ...who, id: "m", text: "hi" });
      f.store.release(c.session, c.lease!);
      expect(() => f.store.saveNote(c.session, c.lease!, "call", "x")).toThrow(/Lease/);
    } finally { f.close(); }
  });
});

// The provider is scripted. All contracts, authorization and loop transitions
// still run in the native Engine binding.
describe.runIf(process.env.VECTORA_TEST_ENGINE === "1")("runtime com binding nativo", () => {
  async function setup(responses: ChatEvent[][]) {
    const { binding } = await loadHostEngine();
    let index = 0;
    const requests: ChatRequest[] = [];
    const engine: HostEngine = { ...binding, async *chatStream(_settings, request) {
      requests.push(request);
      const events = responses[index++];
      if (!events) throw new Error("Provider scripted exhausted");
      yield* events;
    } };
    const sent: string[] = [];
    const approvals: { turnId: string; digest: string }[] = [];
    const channel: ChannelAdapter = {
      async send(_who, text) { sent.push(text); },
      async requestApproval(_who, turnId, request) { approvals.push({ turnId, digest: request.binding_digest }); },
    };
    return { engine, channel, sent, approvals, requests };
  }
  const done = (text: string): ChatEvent[] => [
    { contract_version: 1, type: "text_delta", text },
    { contract_version: 1, type: "completed", finish_reason: "stop" },
  ];
  const note: ChatEvent[] = [
    { contract_version: 1, type: "tool_call_delta",
      call: { index: 0, id: "call-1", name: "note_save", arguments_fragment: '{"text":"lembrete"}' } },
    { contract_version: 1, type: "completed", finish_reason: "tool_calls" },
  ];
  it("recusa outro operador antes de usar as credenciais do provider", async () => {
    const f = fixture();
    const t = await setup([done("não deve executar")]);
    try {
      const runtime = new HostRuntime(t.engine, f.store, t.channel, { operator: "op", approvalUsers: ["alice"], baseUrl: "http://localhost/v1", model: "test" });
      await expect(runtime.receive({ ...who, operator: "outro", id: "m", text: "oi" })).rejects.toThrow(/Operador/);
      await expect(runtime.resume({ ...who, operator: "outro" })).rejects.toThrow(/Operador/);
      expect(t.requests).toHaveLength(0);
      expect(f.store.db.prepare("SELECT count(*) AS n FROM host_sessions").get()?.n).toBe(0);
    } finally { f.close(); }
  });
  it("persiste aprovação, reinicia e executa uma única vez", async () => {
    const f = fixture();
    const t = await setup([note, done("Salvo")]);
    const options = { operator: "op", approvalUsers: ["alice"], baseUrl: "http://localhost/v1", model: "test" };
    try {
      const runtime = new HostRuntime(t.engine, f.store, t.channel, options);
      await runtime.receive({ ...who, id: "m1", text: "salve uma nota" });
      expect(t.approvals).toHaveLength(1);
      expect(f.store.db.prepare("SELECT count(*) AS n FROM host_notes").get()?.n).toBe(0);
      const reopened = new SessionStore(f.path);
      try {
        const resumed = new HostRuntime(t.engine, reopened, t.channel, options);
        await resumed.resume(who);
        const a = t.approvals[0]!;
        await expect(resumed.approve({ ...who, user: "bob", turnId: a.turnId,
          bindingDigest: a.digest, approved: true })).rejects.toThrow();
        await resumed.approve({ ...who, turnId: a.turnId, bindingDigest: a.digest, approved: true });
        expect(t.sent).toEqual(["Salvo"]);
        expect(reopened.db.prepare("SELECT count(*) AS n FROM host_notes").get()?.n).toBe(1);
        await expect(resumed.approve({ ...who, turnId: a.turnId, bindingDigest: a.digest, approved: true })).rejects.toThrow();
        await resumed.receive({ ...who, id: "m1", text: "salve uma nota" });
        expect(t.sent).toHaveLength(1);
      } finally { reopened.close(); }
    } finally { f.close(); }
  });
  it("não executa nenhuma chamada enquanto o lote aguarda todas as aprovações", async () => {
    const f = fixture();
    const batch: ChatEvent[] = [
      { contract_version: 1, type: "tool_call_delta", call: { index: 0, id: "read", name: "time_now", arguments_fragment: "{}" } },
      { contract_version: 1, type: "tool_call_delta", call: { index: 1, id: "a", name: "note_save", arguments_fragment: '{"text":"A"}' } },
      { contract_version: 1, type: "tool_call_delta", call: { index: 2, id: "b", name: "note_save", arguments_fragment: '{"text":"B"}' } },
      { contract_version: 1, type: "completed", finish_reason: "tool_calls" },
    ];
    const t = await setup([batch, done("feito")]);
    try {
      const runtime = new HostRuntime(t.engine, f.store, t.channel, { operator: "op", approvalUsers: ["alice"], baseUrl: "http://localhost/v1", model: "test" });
      await runtime.receive({ ...who, id: "batch", text: "salve" });
      expect(t.approvals).toHaveLength(2);
      const first = t.approvals[0]!;
      const second = t.approvals[1]!;
      await runtime.approve({ ...who, turnId: first.turnId, bindingDigest: first.digest, approved: true });
      expect(f.store.db.prepare("SELECT count(*) AS n FROM host_notes").get()?.n).toBe(0);
      await runtime.approve({ ...who, turnId: second.turnId, bindingDigest: second.digest, approved: true });
      expect(f.store.db.prepare("SELECT count(*) AS n FROM host_notes").get()?.n).toBe(2);
      expect(t.sent).toEqual(["feito"]);
      expect(t.requests[0]?.tools?.map((tool) => tool.name)).toEqual(["time_now", "note_save", "note_list", "note_search"]);
      const history = JSON.stringify(t.requests[1]?.messages);
      expect(history).toContain("note_save");
      expect(history).toContain("time_now");
    } finally { f.close(); }
  });
  it("reconcilia um efeito interrompido sem repeti-lo", async () => {
    const f = fixture();
    const t = await setup([note]);
    t.engine.submitToolResult = () => { throw new Error("interrupção simulada"); };
    try {
      const runtime = new HostRuntime(t.engine, f.store, t.channel, { operator: "op", approvalUsers: ["alice"], baseUrl: "http://localhost/v1", model: "test" });
      await runtime.receive({ ...who, id: "crash", text: "salve" });
      const a = t.approvals[0]!;
      await expect(runtime.approve({ ...who, turnId: a.turnId, bindingDigest: a.digest, approved: true }))
        .rejects.toThrow(/interrupção/);
      expect(f.store.db.prepare("SELECT count(*) AS n FROM host_notes").get()?.n).toBe(1);
      const [turn] = f.store.recover(who);
      expect(turn?.checkpoint?.loop.phase).toBe("recovery_required");
      await runtime.reconcileAndCancel(who, a.turnId, [{
        contract_version: t.engine.toolResultContractVersion(), run_id: a.turnId, turn_id: a.turnId,
        call_id: "call-1", tool_name: "note.save", status: "cancelled", effect_state: "applied", parts: [],
      }]);
      expect(f.store.db.prepare("SELECT count(*) AS n FROM host_notes").get()?.n).toBe(1);
      expect(t.sent).toHaveLength(0);
    } finally { f.close(); }
  });
  it("cancela aprovação expirada sem aplicar efeito", async () => {
    const f = fixture();
    const t = await setup([note]);
    try {
      const runtime = new HostRuntime(t.engine, f.store, t.channel, { operator: "op", approvalUsers: ["alice"], baseUrl: "http://localhost/v1", model: "test" });
      await runtime.receive({ ...who, id: "expired", text: "salve" });
      const a = t.approvals[0]!;
      f.store.db.prepare("UPDATE host_turns SET checkpoint=json_set(checkpoint, '$.policy.snapshot.expires_at_ms', 1) WHERE id=?").run(a.turnId);
      await runtime.approve({ ...who, turnId: a.turnId, bindingDigest: a.digest, approved: true });
      expect(f.store.db.prepare("SELECT count(*) AS n FROM host_notes").get()?.n).toBe(0);
    } finally { f.close(); }
  });
  it("cancela uma chamada ao provedor sem executar ferramentas", async () => {
    const f = fixture();
    const t = await setup([]);
    t.engine.chatStream = async function* () {
      await new Promise((resolve) => setTimeout(resolve, 50));
      yield* done("tarde");
    };
    const controller = new AbortController();
    try {
      const runtime = new HostRuntime(t.engine, f.store, t.channel, { operator: "op", approvalUsers: ["alice"], baseUrl: "http://localhost/v1", model: "test" });
      const running = runtime.receive({ ...who, id: "cancel", text: "oi" }, controller.signal);
      setTimeout(() => controller.abort(), 10);
      await running;
      expect(f.store.db.prepare("SELECT status FROM host_turns").get()?.status).toBe("cancelled");
      expect(t.sent).toHaveLength(0);
    } finally { f.close(); }
  });
  it("nega sem executar e mantém o turno cancelado", async () => {
    const f = fixture();
    const t = await setup([note]);
    try {
      const runtime = new HostRuntime(t.engine, f.store, t.channel, { operator: "op", approvalUsers: ["alice"], baseUrl: "http://localhost/v1", model: "test" });
      await runtime.receive({ ...who, id: "m", text: "salve" });
      const a = t.approvals[0]!;
      await runtime.approve({ ...who, turnId: a.turnId, bindingDigest: a.digest, approved: false });
      expect(f.store.db.prepare("SELECT count(*) AS n FROM host_notes").get()?.n).toBe(0);
    } finally { f.close(); }
  });
  it("mantém a resposta na outbox se o canal falhar e reenvia sem chamar o modelo", async () => {
    const f = fixture();
    const t = await setup([done("Resposta")]);
    try {
      let fail = true;
      const ids: string[] = [];
      t.channel.send = async (_identity, text, id) => {
        ids.push(id!);
        if (fail) throw new Error("canal offline");
        t.sent.push(text);
      };
      const runtime = new HostRuntime(t.engine, f.store, t.channel, { operator: "op", approvalUsers: ["alice"], baseUrl: "http://localhost/v1", model: "test" });
      const message = { ...who, id: "retry", text: "oi" };
      await expect(runtime.receive(message)).rejects.toThrow("canal offline");
      fail = false;
      await runtime.receive(message);
      expect(t.requests).toHaveLength(1);
      expect(t.sent).toEqual(["Resposta"]);
      expect(ids[0]).toBe(ids[1]);
    } finally { f.close(); }
  });
  it("encerra falha do provedor e libera a mensagem seguinte", async () => {
    const f = fixture();
    const t = await setup([]);
    try {
      const runtime = new HostRuntime(t.engine, f.store, t.channel, { operator: "op", approvalUsers: ["alice"], baseUrl: "http://localhost/v1", model: "test" });
      await runtime.receive({ ...who, id: "fail", text: "oi" });
      expect(t.sent[0]).toMatch(/provedor/);
      expect(f.store.db.prepare("SELECT status FROM host_turns WHERE message_id='fail'").get()?.status).toBe("cancelled");
    } finally { f.close(); }
  });
  it("recupera histórico e não repete turno concluído", async () => {
    const f = fixture();
    const t = await setup([done("Olá"), done("Segundo")]);
    try {
      const runtime = new HostRuntime(t.engine, f.store, t.channel, { operator: "op", approvalUsers: ["alice"], baseUrl: "http://localhost/v1", model: "test" });
      await runtime.receive({ ...who, id: "1", text: "oi" });
      await runtime.receive({ ...who, id: "2", text: "mais" });
      expect(t.sent).toEqual(["Olá", "Segundo"]);
      const history = f.store.claimMessage({ ...who, id: "3", text: "novo" });
      expect(history.history).toHaveLength(4);
      f.store.release(history.session, history.lease!);
    } finally { f.close(); }
  });
});

describe.runIf(process.env.VECTORA_TEST_ENGINE === "1")("apresentação de aprovação", () => {
  it("falha ao enviar solicitação não joga em recovery e a varredura reapresenta", async () => {
    const f = fixture();
    const { binding } = await loadHostEngine();
    let index = 0;
    const responses: ChatEvent[][] = [
      [{ contract_version: 1, type: "tool_call_delta",
        call: { index: 0, id: "call-1", name: "note_save", arguments_fragment: '{"text":"lembrete"}' } },
       { contract_version: 1, type: "completed", finish_reason: "tool_calls" }],
      [{ contract_version: 1, type: "text_delta", text: "Salvo" },
       { contract_version: 1, type: "completed", finish_reason: "stop" }],
    ];
    const engine: HostEngine = { ...binding, async *chatStream() { yield* responses[index++]!; } };
    const sent: string[] = [];
    const approvals: { turnId: string; digest: string }[] = [];
    let failPresentation = true;
    const channel: ChannelAdapter = {
      async send(_who, text) { sent.push(text); },
      async requestApproval(_who, turnId, request) {
        if (failPresentation) throw new Error("canal indisponível");
        approvals.push({ turnId, digest: request.binding_digest });
      },
    };
    try {
      const runtime = new HostRuntime(engine, f.store, channel,
        { operator: "op", approvalUsers: ["alice"], baseUrl: "http://localhost/v1", model: "test" });
      await runtime.receive({ ...who, id: "m1", text: "salve" });
      const session = JSON.stringify(["op", "memory", "alice", "one"]);
      expect(f.store.pending(session)).toHaveLength(1);
      expect(f.store.recoveryTurns(session)).toHaveLength(0);
      failPresentation = false;
      await runtime.sweep();
      expect(approvals).toHaveLength(1);
      await runtime.approve({ ...who, turnId: approvals[0]!.turnId,
        bindingDigest: approvals[0]!.digest, approved: true });
      expect(sent).toEqual(["Salvo"]);
    } finally { f.close(); }
  });
});

describe.runIf(process.env.VECTORA_TEST_ENGINE === "1")("usage, transcrição e orçamento de tokens", () => {
  it("registra usage do turno e barra o próximo ao estourar o orçamento", async () => {
    const f = fixture();
    const { binding } = await loadHostEngine();
    const engine: HostEngine = { ...binding, async *chatStream() {
      yield { contract_version: 1, type: "text_delta", text: "oi" } as ChatEvent;
      yield { contract_version: 1, type: "usage",
        usage: { input_tokens: 100, output_tokens: 50, total_tokens: 150 } } as unknown as ChatEvent;
      yield { contract_version: 1, type: "completed", finish_reason: "stop" } as ChatEvent;
    } };
    const sent: string[] = [];
    const channel: ChannelAdapter = {
      async send(_who, text) { sent.push(text); },
      async requestApproval() {},
    };
    try {
      const runtime = new HostRuntime(engine, f.store, channel, {
        operator: "op", baseUrl: "http://localhost/v1", model: "test", tokensPerDay: 100,
      });
      await runtime.receive({ ...who, id: "m1", text: "olá" });
      expect(sent).toEqual(["oi"]);
      expect(f.store.usageTotals(0, { operator: "op" }).totalTokens).toBeGreaterThanOrEqual(0);
      const totals = f.store.usageTotals(Date.now() - 86_400_000, { operator: "op" });
      expect(totals.calls).toBe(1);
      await expect(runtime.receive({ ...who, id: "m2", text: "de novo" }))
        .rejects.toThrow(/tokens/);
    } finally { f.close(); }
  });
  it("transcreve áudio recebido antes do turno", async () => {
    const f = fixture();
    const { binding } = await loadHostEngine();
    let transcribed = false;
    const engine: HostEngine = { ...binding,
      async *chatStream() {
        yield { contract_version: 1, type: "text_delta", text: "entendi" } as ChatEvent;
        yield { contract_version: 1, type: "completed", finish_reason: "stop" } as ChatEvent;
      },
      transcribeEphemeral: async () => {
        transcribed = true;
        return { contract_version: 1, response_format: "json", text: "mensagem falada",
          segments: [], words: [] };
      },
    };
    const sent: string[] = [];
    const channel: ChannelAdapter = {
      async send(_who, text) { sent.push(text); },
      async requestApproval() {},
    };
    try {
      const runtime = new HostRuntime(engine, f.store, channel, {
        operator: "op", baseUrl: "http://localhost/v1", model: "test",
        transcription: { protocol: "open_ai_compatible", model: "whisper-1" },
      });
      await runtime.receive({ ...who, id: "a1", text: "",
        audio: { bytes: new Uint8Array([1, 2, 3]), mimeType: "audio/ogg" } });
      expect(transcribed).toBe(true);
      expect(sent).toEqual(["entendi"]);
      const row = f.store.db.prepare("SELECT message FROM host_turns").get() as { message: string };
      expect(row.message).toContain("mensagem falada");
    } finally { f.close(); }
  });
});
