import { createHash, randomUUID } from "node:crypto";
import type { ChatCompletion, ChatEvent, ChatRequest, ConversationEventKind, DecisionConfig, FallbackCandidateSettings, ToolContract, ToolResult } from "./engine-contract.js";
import { toolRiskRequest } from "./decision.js";
import { chatErrorMessage, isRetryableChatError } from "./engine-errors.js";
import { parseTokenUsage, usageFromEvents } from "./usage.js";
import type { ToolContext } from "./tools.js";
import type { HostEngine } from "./engine-loader.js";
import { sessionKey, type ChannelAdapter, type ChannelApproval, type ChannelIdentity, type ChannelMessage } from "./channel.js";
import { LEASE_MS, SessionStore, type Checkpoint, type ScopeLimits } from "./session-store.js";
import { executeHostTool, hostTools, hostToolName, providerToolName } from "./tools.js";

export interface HostOptions {
  operator: string; baseUrl: string; model: string; apiKey?: string;
  approvalUsers?: readonly string[];
  messagesPerMinute?: number;
  /** Teto de turnos por sessão em 24h; 0/ausente = sem teto diário. */
  turnsPerDay?: number;
  persona?: string;
  /** Canal deste runtime; a varredura nunca toca sessões de outro canal. */
  channelName?: string;
  /** Allowlist atual do canal; usuário removido não executa nem recebe. */
  authorizeIdentity?: (identity: ChannelIdentity) => boolean;
  /** Tetos por usuário/canal/operador além do teto por sessão. */
  scopeLimits?: ScopeLimits;
  /** Candidatos ordenados de fallback (perfis da config versionada). */
  fallbackCandidates?: FallbackCandidateSettings[];
  embeddings?: ToolContext["embeddings"];
  transcription?: {
    protocol: "open_ai" | "open_ai_compatible";
    baseUrl?: string;
    apiKey?: string;
    model: string;
    language?: string;
  };
  /** Orçamento de tokens em 24h (operador e/ou usuário). */
  tokensPerDay?: number;
  tokensPerDayPerUser?: number;
  /** Decision Models ligado: avaliação tool_risk da Engine antes do lote. */
  decision?: {
    config: DecisionConfig;
    mode: "shadow" | "advisory" | "enforced";
    surfaces: readonly string[];
  };
}
const digest = (s: string) => createHash("sha256").update(s).digest("hex");
const operation = () => randomUUID();
const assistantMessage = (c: ChatCompletion): ChatRequest["messages"][number] =>
  ({ role: "assistant", content: c.content, ...(c.tool_calls.length ? { tool_calls: c.tool_calls } : {}) });
function mapCallNames(value: unknown, map: (name: string) => string): unknown {
  if (!value || typeof value !== "object" || Array.isArray(value)) return value;
  const call = value as Record<string, unknown>;
  return typeof call.name === "string" ? { ...call, name: map(call.name) } : value;
}
function providerMessages(messages: ChatRequest["messages"]): ChatRequest["messages"] {
  return messages.map((message) => {
    if (!message || typeof message !== "object" || Array.isArray(message)) return message;
    const m = message as Record<string, unknown>;
    return { ...m, ...(typeof m.name === "string" ? { name: providerToolName(m.name) } : {}),
      ...(Array.isArray(m.tool_calls) ? { tool_calls: m.tool_calls.map((c) => mapCallNames(c, providerToolName)) } : {}) } as ChatRequest["messages"][number];
  });
}


/** Channel host. The Engine owns the run, policy and model/tool state machines. */
export class HostRuntime {
  private readonly tools: ToolContract[];
  /** Mutex por sessão: sweep e pump concorrentes não entregam duplicado. */
  private readonly pumpChains = new Map<string, Promise<void>>();
  constructor(private readonly engine: HostEngine, private readonly store: SessionStore,
    private readonly channel: ChannelAdapter, private options: HostOptions) {
    if (options.persona && options.persona.length > 4096) throw new Error("Persona excede o limite");
    this.tools = hostTools(engine.toolContractVersion());
  }
  /** Recarrega opções (persona/provider/fallback/orçamento) sem reiniciar. */
  updateOptions(options: Partial<HostOptions>): void {
    this.options = { ...this.options, ...options };
  }
  private assertOperator(identity: ChannelIdentity) {
    if (!this.options.operator.trim() || identity.operator !== this.options.operator)
      throw new Error("Operador não autorizado para este runtime");
  }
  async receive(message: ChannelMessage, signal?: AbortSignal): Promise<void> {
    this.assertOperator(message);
    message = await this.transcribe(message);
    this.assertTokenBudget(message);
    await this.expireApprovals(message);
    const perMinute = this.options.messagesPerMinute ?? 30;
    const claim = this.store.claimMessage(message, perMinute, this.options.turnsPerDay ?? 0, {
      messagesPerMinutePerUser: perMinute,
      ...(this.options.turnsPerDay ? { turnsPerDayPerUser: this.options.turnsPerDay } : {}),
      ...this.options.scopeLimits,
    });
    if (claim.lease) await this.start(message, claim.session, claim.lease, claim.turn.id, claim.history, signal);
    await this.pump(message, signal);
  }

  /** Áudio vira texto via transcribeEphemeral da Engine; sem provider, avisa sem gastar turno. */
  private async transcribe(message: ChannelMessage): Promise<ChannelMessage> {
    if (!message.audio) return message;
    const transcription = this.options.transcription;
    if (!transcription || !this.engine.transcribeEphemeral) {
      const session = sessionKey(message);
      this.store.enqueueOutbox(session, `audio:${message.id}`,
        "Recebi seu áudio, mas a transcrição não está configurada nesta instância. Envie em texto, por favor.");
      await this.pump(message);
      throw new Error("Transcrição não configurada");
    }
    const bytes = message.audio.bytes;
    if (!bytes.length || bytes.length > 25 * 1024 * 1024)
      throw new Error("Áudio fora do tamanho aceito para transcrição");
    const assetId = `audio-${message.id}`;
    const result = await this.engine.transcribeEphemeral(
      { protocol: transcription.protocol, settings: {
        ...(transcription.baseUrl ? { base_url: transcription.baseUrl } : {}),
        ...(transcription.apiKey ? { api_key: transcription.apiKey } : {}),
      } },
      { contract_version: this.engine.transcriptionContractVersion?.() ?? 1,
        model: transcription.model,
        ...(transcription.language ? { language: transcription.language } : {}),
        media_ref: { asset_id: assetId,
          sha256: createHash("sha256").update(bytes).digest("hex"),
          mime_type: message.audio.mimeType, size_bytes: bytes.length,
          name: message.audio.name ?? "audio.ogg" } },
      { assets: { [assetId]: bytes } },
    );
    const text = [message.text.trim(), result.text.trim()].filter(Boolean).join("\n");
    if (!text) throw new Error("Transcrição vazia");
    const { audio: _audio, ...rest } = message;
    return { ...rest, text };
  }

  private assertTokenBudget(message: ChannelMessage): void {
    const since = Date.now() - 86_400_000;
    if (this.options.tokensPerDay &&
        this.store.usageTotals(since, { operator: message.operator }).totalTokens >= this.options.tokensPerDay)
      throw new Error("Orçamento diário de tokens excedido para este operador");
    if (this.options.tokensPerDayPerUser &&
        this.store.usageTotals(since, { operator: message.operator, user: message.user }).totalTokens >=
          this.options.tokensPerDayPerUser)
      throw new Error("Orçamento diário de tokens excedido para este usuário");
  }

  /** Evento de conversa da Engine (progresso/aprovação/terminal/usage); nunca quebra o canal. */
  private emitConversation(
    identity: ChannelIdentity, turnId: string, kind: ConversationEventKind,
  ): void {
    const append = this.engine.sqliteConversationAppendEvent;
    if (!append || this.store.path === ":memory:") return;
    const draft = {
      contract_version: this.engine.conversationEventContractVersion?.() ?? 1,
      event_id: randomUUID(),
      conversation_id: digest(sessionKey(identity)),
      turn_id: turnId,
      run_id: turnId,
      timestamp_ms: Date.now(),
      source: "vectora-bot",
      kind,
    };
    void (async () => {
      const validated = this.engine.validateConversationEvent
        ? this.engine.validateConversationEvent({ ...draft, sequence: 0 }) : draft;
      const { sequence: _sequence, ...rest } = validated as typeof draft & { sequence?: number };
      await append(this.store.path, identity.operator, rest);
    })().catch(() => { /* evento é telemetria durável, não caminho crítico */ });
  }

  private async start(message: ChannelMessage, session: string, lease: string, id: string,
    history: ChatRequest["messages"], signal?: AbortSignal) {
    await this.withLease(session, lease, id, async () => {
      const run = this.engine.transitionRun(this.engine.createRun({
        contract_version: this.engine.runContractVersion(), run_id: id, turn_id: id,
        thread_id: digest(session), idempotency_key: digest(JSON.stringify([session, message.id])),
        actor_id: message.user, scope_id: message.operator, model: this.options.model,
        capabilities: this.tools.map((tool) => tool.required_capability),
      }), "running");
      const policy = await this.engine.sqliteToolPolicySave(this.store.path, session, run, {
        contract_version: this.engine.toolPolicyContractVersion(), run_id: id, turn_id: id,
        thread_id: run.identity.thread_id, actor_id: message.user, scope_id: message.operator,
        policy_digest: digest(JSON.stringify(this.tools)), revision: "1",
        approval_mode: "require_all_effects", expires_at_ms: Date.now() + 300_000,
      }, operation(), Date.now());
      const checkpoint: Checkpoint = { run, policy, loop: this.engine.startModelToolLoop(id, id, {
        max_model_turns: 12, max_tool_calls: 24,
      }), messages: [...history, { role: "user", content: message.text }] };
      this.store.save(session, lease, id, "running", checkpoint);
      await this.drive(message, session, lease, id, checkpoint, signal);
    });
  }

  private async expireApprovals(identity: ChannelIdentity) {
    for (const turn of this.store.pending(sessionKey(identity))) {
      if ((turn.checkpoint?.policy.snapshot.expires_at_ms ?? Infinity) <= Date.now()) {
        await this.approve({ ...identity, turnId: turn.id,
          bindingDigest: turn.checkpoint!.policy.approval_requests[0]!.binding_digest, approved: false });
      }
    }
  }

  /** Deliver persisted responses and process queued messages in arrival order. */
  private pump(identity: ChannelIdentity, signal?: AbortSignal): Promise<void> {
    const session = sessionKey(identity);
    const previous = this.pumpChains.get(session) ?? Promise.resolve();
    const run = previous.catch(() => {}).then(() => this.pumpLocked(identity, session, signal));
    this.pumpChains.set(session, run);
    void run.catch(() => {}).finally(() => {
      if (this.pumpChains.get(session) === run) this.pumpChains.delete(session);
    });
    return run;
  }

  private async pumpLocked(identity: ChannelIdentity, session: string, signal?: AbortSignal) {
    const attempted = new Set<string>();
    let firstFailure: unknown;
    for (;;) {
      // Falha num item da outbox não bloqueia os demais nem a fila:
      // tenta cada item uma vez por pump e segue para os próximos.
      for (const item of this.store.outbox(session)) {
        if (attempted.has(item.turn_id)) continue;
        attempted.add(item.turn_id);
        try {
          await this.channel.send(identity, item.text, item.turn_id);
          this.store.delivered(session, item.turn_id);
        } catch (error) { firstFailure ??= error; }
      }
      if (signal?.aborted) break;
      const next = this.store.claimQueued(session);
      if (!next) break;
      this.assertOperator(next.message);
      if (this.options.channelName && next.message.channel !== this.options.channelName)
        throw new Error("Turno enfileirado pertence a outro canal");
      if (this.options.authorizeIdentity && !this.options.authorizeIdentity(next.message))
        throw new Error("Usuário não está mais na allowlist do canal");
      await this.start(next.message, session, next.lease, next.turn.id, next.history, signal);
    }
    if (firstFailure) throw firstFailure;
  }

  /**
   * Varredura temporal: expira aprovações vencidas e tenta entregar a
   * outbox de todas as sessões do operador, sem depender de mensagem nova.
   * Falha numa sessão não bloqueia as demais.
   */
  async sweep(): Promise<{ identities: number; failures: number }> {
    let failures = 0;
    const identities = this.store.listIdentities({
      operator: this.options.operator,
      ...(this.options.channelName ? { channel: this.options.channelName } : {}),
    }).filter((identity) => !this.options.authorizeIdentity ||
      this.options.authorizeIdentity(identity));
    for (const identity of identities) {
      try {
        await this.recoverExpired(identity);
        await this.expireApprovals(identity);
        await this.presentApprovals(identity, true);
        await this.pump(identity);
      } catch { failures += 1; }
    }
    return { identities: identities.length, failures };
  }

  /**
   * Turno running/executing com lease expirado vira recovery na varredura
   * (não trava a sessão para sempre): sem efeito incerto, cancela sem
   * repetir efeitos e avisa; com efeito incerto, avisa e aguarda
   * reconciliação manual do operador.
   */
  private async recoverExpired(identity: ChannelIdentity): Promise<void> {
    const session = sessionKey(identity);
    let interrupted;
    try {
      interrupted = this.store.recover(identity);
    } catch { return; /* lease ainda ativo: turno em andamento */ }
    for (const turn of interrupted) {
      const uncertain = turn.checkpoint?.loop.pending_results.some(
        (pending) => !pending.result || pending.result.effect_state === "unknown");
      if (!uncertain) {
        try {
          await this.reconcileAndCancel(identity, turn.id, []);
          this.store.enqueueOutbox(session, `recovery:${turn.id}`,
            "Um turno anterior foi interrompido e cancelado sem repetir efeitos. Envie a mensagem novamente se ainda quiser.");
          continue;
        } catch { /* cai para o aviso de reconciliação manual */ }
      }
      this.store.enqueueOutbox(session, `recovery:${turn.id}`,
        `Um turno anterior (${turn.id}) foi interrompido com efeitos incertos e aguarda reconciliação manual do operador antes de continuar.`);
    }
  }

  /** (Re)apresenta solicitações de aprovação pendentes ao canal. */
  private async presentApprovals(identity: ChannelIdentity, onlyUnpresented = false): Promise<void> {
    const session = sessionKey(identity);
    const turns = onlyUnpresented
      ? this.store.unpresentedApprovals(session) : this.store.pending(session);
    for (const turn of turns) {
      const cp = turn.checkpoint!;
      let presented = true;
      for (const request of cp.policy.approval_requests) {
        if (cp.policy.approval_grants.some((grant) => grant.binding_digest === request.binding_digest)) continue;
        const call = cp.completion?.tool_calls.find((value) =>
          typeof value === "object" && value !== null && !Array.isArray(value) && value.id === request.call_id);
        try {
          await this.channel.requestApproval(identity, turn.id, request,
            call && typeof call === "object" && !Array.isArray(call) ? call.arguments : undefined);
        } catch { presented = false; }
      }
      if (presented) this.store.markApprovalPresented(session, turn.id);
    }
  }

  /** Agenda a varredura temporal; devolve a função de parada. */
  startSweep(intervalMs = 60_000): () => void {
    if (!Number.isSafeInteger(intervalMs) || intervalMs < 1_000)
      throw new Error("Intervalo de varredura inválido");
    const timer = setInterval(() => { void this.sweep().catch(() => {}); }, intervalMs);
    timer.unref();
    return () => clearInterval(timer);
  }

  async resume(identity: ChannelIdentity): Promise<void> {
    this.assertOperator(identity);
    await this.expireApprovals(identity);
    await this.recoverExpired(identity);
    const interrupted = this.store.recoveryTurns(sessionKey(identity));
    if (interrupted.length) throw new Error("Há turnos interrompidos para reconciliação manual: " +
      interrupted.map((turn) => turn.id).join(", "));
    await this.pump(identity);
    await this.presentApprovals(identity);
  }

  /** Cancel an interrupted turn only after the operator has confirmed every uncertain effect. */
  async reconcileAndCancel(identity: ChannelIdentity, id: string, outcomes: ToolResult[]): Promise<void> {
    this.assertOperator(identity);
    const session = sessionKey(identity);
    const { lease, turn } = this.store.claimRecovery(session, id);
    try {
      const cp = turn.checkpoint;
      if (!cp) {
        if (outcomes.length) throw new Error("Resultados inesperados");
        this.store.release(session, lease);
        this.store.cancelRecovery(identity, id);
        return;
      }
      if (["awaiting_tool_results", "cancelling", "recovery_required"].includes(cp.loop.phase))
        cp.loop = this.engine.recoverModelToolLoop(cp.loop).state;
      cp.loop = this.engine.cancelModelToolLoop(cp.loop).state;
      for (const result of outcomes) cp.loop = this.engine.reconcileToolResult(cp.loop, result).state;
      if (cp.loop.phase !== "cancelled") throw new Error("Há efeitos pendentes de reconciliação");
      if (cp.run.status !== "recovery_required")
        cp.run = this.engine.transitionRun(cp.run, "recovery_required");
      cp.run = this.engine.transitionRun(cp.run, "cancelled");
      this.store.save(session, lease, id, "cancelled", cp);
    } finally { this.store.release(session, lease); }
  }

  async approve(answer: ChannelApproval, signal?: AbortSignal): Promise<void> {
    this.assertOperator(answer);
    if (!this.options.approvalUsers?.includes(answer.user) && answer.approved)
      throw new Error("Usuário sem permissão para aprovar efeitos");
    const session = sessionKey(answer);
    const { lease, turn } = this.store.claimApproval(session, answer.turnId);
    await this.withLease(session, lease, turn.id, async () => {
      const cp = turn.checkpoint!;
      const request = cp.policy.approval_requests.find((r) => r.binding_digest === answer.bindingDigest);
      if (!request || !cp.completion) throw new Error("Aprovação não corresponde ao turno");
      if (!answer.approved || (cp.policy.snapshot.expires_at_ms ?? Infinity) <= Date.now()) {
        cp.loop = this.engine.cancelModelToolLoop(cp.loop).state;
        cp.run = this.engine.transitionRun(cp.run, "cancelled");
        this.store.save(session, lease, turn.id, "cancelled", cp, "Ação negada. Turno cancelado.");
        return;
      }
      this.store.save(session, lease, turn.id, "running", cp);
      const now = Date.now();
      cp.policy = await this.engine.sqliteToolPolicyRecordApproval(this.store.path, session, cp.policy,
        request, { contract_version: this.engine.toolPolicyContractVersion(), binding_digest: request.binding_digest,
          approved_by: answer.user, issued_at_ms: now, expires_at_ms: now + 300_000 }, operation(), now);
      cp.run = this.engine.transitionRun(cp.run, "running");
      await this.authorizeAndContinue(answer, session, lease, turn.id, cp, signal);
    });
    await this.pump(answer, signal);
  }

  private async authorizeAndContinue(identity: ChannelIdentity, session: string, lease: string,
    id: string, cp: Checkpoint, signal?: AbortSignal): Promise<void> {
    if (!cp.completion) throw new Error("Conclusão ausente");
    const result = await this.engine.sqliteToolPolicyAuthorize(this.store.path, session, cp.policy,
      cp.run, cp.completion, this.tools, {}, operation(), Date.now());
    cp.policy = result.state;
    if (result.evaluation.status === "awaiting_approval") {
      if (!this.options.approvalUsers?.includes(identity.user)) {
        cp.loop = this.engine.cancelModelToolLoop(cp.loop).state;
        cp.run = this.engine.transitionRun(cp.run, "cancelled");
        this.store.save(session, lease, id, "cancelled", cp, "Ação não autorizada para este usuário.");
        return;
      }
      cp.run = this.engine.transitionRun(cp.run, "waiting_approval");
      this.store.save(session, lease, id, "approval", cp);
      // Falha ao enviar a solicitação não joga o turno em recovery: ele
      // fica em approval sem marca de apresentação e a varredura/resume
      // reapresenta até entregar.
      let presented = true;
      for (const decision of result.evaluation.decisions) {
        if (decision.decision !== "require_approval") continue;
        try {
          await this.channel.requestApproval(identity, id, decision.request,
            (cp.completion.tool_calls.find((call) =>
              typeof call === "object" && call !== null && !Array.isArray(call) && call.id === decision.request.call_id) as
              { arguments?: unknown } | undefined)?.arguments);
        } catch { presented = false; }
      }
      if (presented) this.store.markApprovalPresented(session, id);
      this.emitConversation(identity, id,
        { type: "approval_requested", data: { approval_id: id } });
      return;
    }
    const dispatch = result.evaluation.dispatch;
    if (!dispatch) throw new Error("A Engine não autorizou o lote");
    // Decision Models (tool_risk): shadow/advisory só observam; enforced
    // com require_human cancela o lote antes de qualquer efeito. Falha do
    // provider em shadow/advisory nunca derruba o turno.
    if (this.options.decision && cp.completion.tool_calls.length &&
        this.options.decision.surfaces.some((surface) =>
          ["hitl", "browser", "mcp", "terminal", "network"].includes(surface))) {
      try {
        const names = cp.completion.tool_calls.map((call) =>
          String((call as { name?: unknown }).name ?? "tool"));
        const evaluation = await this.engine.decisionEvaluate(
          this.options.decision.config, "tool_risk",
          toolRiskRequest(names, identity.channel));
        if (this.options.decision.mode === "enforced" &&
            evaluation.audit.require_human) {
          cp.loop = this.engine.cancelModelToolLoop(cp.loop).state;
          cp.run = this.engine.transitionRun(cp.run, "cancelled");
          this.store.save(session, lease, id, "cancelled", cp,
            "Decision Models exigiu revisão humana. Turno cancelado.");
          this.emitConversation(identity, id,
            { type: "terminal", data: { status: "cancelled" } });
          return;
        }
      } catch (error) {
        if (this.options.decision.mode === "enforced") throw error;
      }
    }
    // Persist the boundary before any adapter can perform an effect.
    cp.run = this.engine.transitionRun(cp.run, "tool_running");
    this.store.save(session, lease, id, "executing", cp);
    let transition = this.engine.acceptModelTurn(cp.loop, cp.completion, dispatch);
    cp.loop = transition.state;
    // The accepted loop contains the pending call identities needed for recovery.
    this.store.save(session, lease, id, "executing", cp);
    if (transition.action.action === "stopped") throw new Error("Limite do runtime atingido");
    if (transition.action.action === "complete") throw new Error("Estado inesperado");
    if (transition.action.action === "execute_tools" || transition.action.action === "continue_with_tool_results") {
      const assistant = transition.action.assistant_completion;
      cp.messages.push(assistantMessage(assistant));
      const results: ToolResult[] = transition.action.action === "continue_with_tool_results"
        ? transition.action.results : [...transition.action.immediate_results];
      if (transition.action.action === "execute_tools") {
        for (const invocation of transition.action.invocations) {
          if (invocation.decision !== "invoke") throw new Error("Invocação inválida");
          if (signal?.aborted) throw new Error("Turno cancelado");
          const call = invocation.call as unknown as { id: string; name: string; arguments: unknown };
          const contract = this.tools.find((t) => t.name === call.name);
          if (!contract) throw new Error("Ferramenta não registrada");
          this.store.renew(session, lease);
          const timeoutMs = invocation.timeout_ms ?? contract.timeout_ms;
          const text = await Promise.race([
            executeHostTool(this.store, session, lease, id, call, {
              identity, engine: this.engine,
              ...(this.options.embeddings ? { embeddings: this.options.embeddings } : {}),
              ...(invocation.idempotency_key ? { idempotencyKey: invocation.idempotency_key } : {}),
            }),
            new Promise<never>((_resolve, reject) =>
              setTimeout(() => reject(new Error(`Ferramenta ${call.name} excedeu ${timeoutMs}ms`)), timeoutMs).unref()),
          ]);
          const result: ToolResult = { contract_version: this.engine.toolResultContractVersion(),
            run_id: id, turn_id: id, call_id: call.id, tool_name: call.name, status: "succeeded",
            effect_state: contract.effect === "read_only" ? "not_applicable" : "applied",
            parts: [{ type: "text", text }] };
          this.engine.validateToolResultOutput(contract, result);
          transition = this.engine.submitToolResult(cp.loop, result);
          cp.loop = transition.state;
          if (transition.action.action === "continue_with_tool_results") {
            results.splice(0, results.length, ...transition.action.results);
          } else if (transition.action.action !== "awaiting_tool_results") throw new Error("Estado de ferramenta inesperado");
          this.store.save(session, lease, id, "executing", cp);
        }
      }
      if (cp.loop.phase !== "awaiting_model") throw new Error("Lote incompleto");
      cp.run = this.engine.transitionRun(cp.run, "running");
      for (const result of results) cp.messages.push(this.engine.toolResultToChatMessage(result));
      delete cp.completion;
      this.store.save(session, lease, id, "running", cp);
      await this.drive(identity, session, lease, id, cp, signal);
      return;
    }
    throw new Error("Transição inesperada");
  }

  private async drive(identity: ChannelIdentity, session: string, lease: string, id: string,
    cp: Checkpoint, signal?: AbortSignal): Promise<void> {
    if (signal?.aborted) {
      cp.loop = this.engine.cancelModelToolLoop(cp.loop).state;
      cp.run = this.engine.transitionRun(cp.run, "cancelled");
      this.store.save(session, lease, id, "cancelled", cp);
      return;
    }
    cp.run = this.engine.transitionRun(cp.run, "waiting_provider");
    this.store.save(session, lease, id, "running", cp);
    this.emitConversation(identity, id, { type: "progress", data: { code: "waiting_provider" } });
    const request = {
      contract_version: this.engine.chatContractVersion(), model: this.options.model,
      messages: providerMessages(this.options.persona
        ? [{ role: "system", content: this.options.persona }, ...cp.messages] : cp.messages),
      tools: this.engine.toolChatDefinitions(this.tools)
        .map((tool) => ({ ...tool, name: providerToolName(tool.name) })),
    };
    const openStream = () => {
      const candidates = this.options.fallbackCandidates;
      if (candidates?.length && this.engine.fallbackChatStream)
        return this.engine.fallbackChatStream({ candidates }, request);
      return this.engine.chatStream({ base_url: this.options.baseUrl,
        ...(this.options.apiKey ? { api_key: this.options.apiKey } : {}) }, request);
    };
    let events: Awaited<ReturnType<typeof collectStream>> | undefined;
    for (let attempt = 0; attempt < 3 && !events; attempt++) {
      try {
        events = await collectStream(openStream(), signal, async (text) => {
          await this.channel.preview?.(identity, id, text);
        });
      } catch (error) {
        if (signal?.aborted || !isRetryableChatError(error) || attempt === 2) {
          cp.loop = this.engine.cancelModelToolLoop(cp.loop).state;
          cp.run = this.engine.transitionRun(cp.run, "cancelled");
          this.store.save(session, lease, id, "cancelled", cp,
            signal?.aborted ? "Turno cancelado." : chatErrorMessage(error));
          this.emitConversation(identity, id,
            { type: "terminal", data: { status: "cancelled" } });
          return;
        }
        await new Promise((resolve) => setTimeout(resolve, 250 * (attempt + 1)));
      }
    }
    cp.run = this.engine.transitionRun(cp.run, "running");
    const completion = this.engine.assembleTurn({ turn_id: id, max_text_bytes: 1_000_000,
      max_tool_calls: 24, max_tool_argument_bytes: 64_000 }, events!);
    const knownTools = this.tools.map((tool) => tool.name);
    completion.tool_calls = completion.tool_calls.map((call) =>
      mapCallNames(call, (name) => hostToolName(name, knownTools)) as typeof call);
    const usage = parseTokenUsage(completion.usage) ?? usageFromEvents(events!);
    if (usage) {
      this.store.recordUsage({
        turnId: id, session, operator: identity.operator, channel: identity.channel,
        user: identity.user, model: completion.selected_model_id ?? this.options.model,
        ...usage,
      });
      this.emitConversation(identity, id, { type: "usage_updated", data: {
        input_tokens: usage.inputTokens, output_tokens: usage.outputTokens } });
    }
    if (!completion.tool_calls.length) {
      // The Engine still validates the final model turn against the loop state.
      const evaluated = await this.engine.sqliteToolPolicyAuthorize(this.store.path, session, cp.policy,
        cp.run, completion, this.tools, {}, operation(), Date.now());
      if (!evaluated.evaluation.dispatch) throw new Error("Conclusão sem despacho válido");
      const finished = this.engine.acceptModelTurn(cp.loop, completion, evaluated.evaluation.dispatch);
      if (finished.action.action !== "complete") throw new Error("Turno incompleto");
      cp.loop = finished.state;
      cp.run = this.engine.transitionRun(this.engine.transitionRun(cp.run, "verifying"), "completed");
      cp.messages.push(assistantMessage(completion));
      this.store.save(session, lease, id, "completed", cp, completion.content);
      this.emitConversation(identity, id, { type: "terminal", data: { status: "completed" } });
      return;
    }
    cp.completion = completion;
    await this.authorizeAndContinue(identity, session, lease, id, cp, signal);
  }

  private async withLease(session: string, lease: string, id: string, fn: () => Promise<void>) {
    const heartbeat = setInterval(() => { try { this.store.renew(session, lease); } catch { /* fenced on next write */ } }, LEASE_MS / 3);
    heartbeat.unref();
    try { await fn(); }
    catch (error) {
      const turn = this.store.getTurn(session, id);
      // Invalid approval must leave the valid request available to its owner.
      if (turn && (turn.status === "running" || turn.status === "executing")) {
        try {
          if (turn.checkpoint && ["awaiting_tool_results", "cancelling", "recovery_required"].includes(turn.checkpoint.loop.phase)) {
            turn.checkpoint.loop = this.engine.recoverModelToolLoop(turn.checkpoint.loop).state;
          }
          if (turn.checkpoint && ["running", "waiting_provider", "tool_running", "waiting_approval"].includes(turn.checkpoint.run.status)) {
            turn.checkpoint.run = this.engine.transitionRun(turn.checkpoint.run, "recovery_required");
          }
          this.store.save(session, lease, id, "recovery", turn.checkpoint);
        } catch { /* A lost lease must never overwrite another owner. */ }
      }
      throw error;
    } finally { clearInterval(heartbeat); this.store.release(session, lease); }
  }
}

async function collectStream(
  iterable: AsyncIterable<ChatEvent>,
  signal: AbortSignal | undefined,
  preview: (text: string) => Promise<void>,
) {
  const events: ChatEvent[] = [];
  const stream = iterable[Symbol.asyncIterator]();
  try {
    for (;;) {
      const next = await nextWithSignal(stream, signal);
      if (next.done) break;
      events.push(next.value);
      if (next.value.type === "text_delta" && typeof next.value.text === "string")
        await preview(next.value.text);
      if (events.length > 100_000) throw new Error("Stream excedeu o limite");
    }
  } finally {
    const closing = stream.return?.(undefined).catch(() => {});
    if (!signal?.aborted) await closing;
  }
  return events;
}

async function nextWithSignal<T>(iterator: AsyncIterator<T>, signal?: AbortSignal): Promise<IteratorResult<T>> {
  if (!signal) return iterator.next();
  if (signal.aborted) throw new Error("Turno cancelado");
  return new Promise((resolve, reject) => {
    const abort = () => reject(new Error("Turno cancelado"));
    signal.addEventListener("abort", abort, { once: true });
    iterator.next().then((v) => { signal.removeEventListener("abort", abort); resolve(v); },
      (e: unknown) => { signal.removeEventListener("abort", abort); reject(e); });
  });
}

/** Orçamento diário do operador via ambiente; ausente = sem teto. */
export function turnBudgetFromEnv(env: NodeJS.ProcessEnv): {
  turnsPerDay?: number; scopeLimits?: ScopeLimits;
} {
  const parse = (key: string): number | undefined => {
    const raw = env[key]?.trim();
    if (!raw) return undefined;
    const value = Number(raw);
    if (!Number.isSafeInteger(value) || value < 1)
      throw new Error(`${key} deve ser um inteiro positivo`);
    return value;
  };
  const turnsPerDay = parse("VECTORA_BOT_TURNS_PER_DAY");
  const scopeLimits: ScopeLimits = {
    ...(parse("VECTORA_BOT_TURNS_PER_DAY_PER_USER")
      ? { turnsPerDayPerUser: parse("VECTORA_BOT_TURNS_PER_DAY_PER_USER") } : {}),
    ...(parse("VECTORA_BOT_TURNS_PER_DAY_PER_CHANNEL")
      ? { turnsPerDayPerChannel: parse("VECTORA_BOT_TURNS_PER_DAY_PER_CHANNEL") } : {}),
    ...(parse("VECTORA_BOT_TURNS_PER_DAY_PER_OPERATOR")
      ? { turnsPerDayPerOperator: parse("VECTORA_BOT_TURNS_PER_DAY_PER_OPERATOR") } : {}),
    ...(parse("VECTORA_BOT_MESSAGES_PER_MINUTE_PER_USER")
      ? { messagesPerMinutePerUser: parse("VECTORA_BOT_MESSAGES_PER_MINUTE_PER_USER") } : {}),
  };
  return {
    ...(turnsPerDay ? { turnsPerDay } : {}),
    ...(Object.keys(scopeLimits).length ? { scopeLimits } : {}),
  };
}
