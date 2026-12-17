import {
  acceptModelTurn,
  assembleTurn,
  createRun,
  prepareToolDispatch,
  startModelToolLoop,
  submitToolResult,
  toolChatDefinitions,
  toolContractVersion,
  toolResultContractVersion,
  toolResultToChatMessage,
  transitionRun,
  validateInstalledSkills,
  chatContractVersion,
  chatStream,
  type ChatEvent,
  type ChatRequest,
  type JsonValue,
  type OpenAiCompatibleSettings,
  type ToolContract,
  type ToolResult,
} from "@vectora/engine";
import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import type { AgentClient } from "../agent-client";
import type { AcpHistoryPersistence } from "../acp-client";
import type { ThreadItem } from "../protocol";
import { PendingServerRequests } from "../pending-server-requests";
import { getArray, getRecord, getString, isRecord, type AppServerNotification, type AppServerRequest, type RequestId, type ResponseDecoder, type RpcError } from "../protocol";
import { providerCall } from "../provider-client-effects";
import { Effect } from "effect";

export interface EngineAgentOptions {
  baseUrl: string;
  apiKey?: string;
  models: readonly string[];
  history?: AcpHistoryPersistence;
  /** Trusted skills selected by the host for this client. */
  skills?: Readonly<Record<string, { version: string; dependencies: Record<string, string>; instructions: string }>>;
  resolveModel?: (model: string) => { baseUrl: string; apiKey?: string; model: string; headers?: Record<string, string> };
}

interface EngineThread {
  id: string;
  model: string;
  messages: JsonValue[];
  tools: ToolContract[];
  toolRoutes: Map<string, { namespace: string | null; tool: string }>;
  persist: boolean;
  turn?: { id: string; abort: AbortController; startedAt: number; items: ThreadItem[] };
}

interface ClientEvents {
  notification: [AppServerNotification];
  request: [AppServerRequest];
  diagnostic: [string];
  exit: [Error];
}

type Stream = (settings: OpenAiCompatibleSettings, request: ChatRequest) => AsyncIterable<ChatEvent>;

/** Bridges OpenBot's host-owned tool approvals and thread notifications to Engine's native chat stream. */
export class EngineAgentClient extends EventEmitter<ClientEvents> implements AgentClient {
  readonly provider = "engine" as const;
  readonly contextCompaction = "unsupported" as const;
  readonly #threads = new Map<string, EngineThread>();
  readonly #requests = new PendingServerRequests((request) => this.emit("request", request));
  #running = false;

  constructor(private readonly options: EngineAgentOptions, private readonly stream: Stream = chatStream) {
    super();
  }

  get readHistory() { return this.options.history?.read; }
  get running(): boolean { return this.#running; }
  start(): void { this.#running = true; }
  stop() {
    return Effect.sync(() => {
      this.#running = false;
      for (const thread of this.#threads.values()) thread.turn?.abort.abort();
      this.#requests.rejectAll("Engine stopped.");
      this.#threads.clear();
    });
  }
  notify(): void {}
  respond(id: RequestId, result: unknown): void { this.#requests.resolve(id, result); }
  respondError(id: RequestId, error: RpcError): void { this.#requests.reject(id, error); }

  request<T>(method: string, params: unknown, decoder: ResponseDecoder<T>) {
    return providerCall(async () => {
      if (!this.#running) throw new Error("Engine client is stopped.");
      let response: unknown;
      switch (method) {
        case "initialize":
        case "plugin/list":
        case "account/rateLimits/read":
          response = method === "plugin/list" ? { marketplaces: [] } : method === "account/rateLimits/read" ? { rateLimits: null, rateLimitsByLimitId: null } : {};
          break;
        case "account/read":
          response = { account: this.options.models.length ? { type: "engine", email: null } : null, requiresOpenaiAuth: false };
          break;
        case "model/list":
          response = { data: this.options.models.map((model) => ({ model, displayName: model, reasoningEffortConfigurable: false })) };
          break;
        case "thread/start":
        case "thread/resume": {
          const id = method === "thread/resume" ? getString(params, "threadId") ?? randomUUID() : randomUUID();
          const existing = this.#threads.get(id);
          if (existing && method === "thread/resume") {
            const model = getString(params, "model");
            if (model && !this.options.models.includes(model)) throw new Error("Engine model is not configured.");
            if (model) existing.model = model;
            existing.tools = [];
            existing.toolRoutes.clear();
            this.#setTools(existing, getArray(params, "dynamicTools"));
            existing.messages = existing.messages.filter((message) => !(isRecord(message) && message.role === "system"));
            existing.messages.unshift(...this.#systemMessages(params));
          }
          if (!existing) {
            const model = getString(params, "model") ?? this.options.models[0];
            if (!model || !this.options.models.includes(model)) throw new Error("Engine model is not configured.");
            const thread: EngineThread = { id, model, messages: [], tools: [], toolRoutes: new Map(), persist: !isRecord(params) || params.persistSession !== false };
            this.#setTools(thread, getArray(params, "dynamicTools"));
            const systemMessages = this.#systemMessages(params);
            if (method === "thread/resume") {
              const read = this.options.history?.read;
              if (!read) throw new Error("Engine thread history is unavailable.");
              let found = false;
              await Effect.runPromise(read({ threadId: id, items: "full" }, (fragment) =>
                Effect.sync(() => {
                  found = true;
                  for (const item of fragment.items) {
                    const messages = item.engineMessages;
                    if (Array.isArray(messages)) thread.messages.push(...messages as JsonValue[]);
                  }
                  return true;
                }),
              ));
              if (!found) throw new Error("Engine thread history was not found.");
            }
            thread.messages.unshift(...systemMessages);
            this.#threads.set(id, thread);
          }
          response = { thread: { id } };
          break;
        }
        case "thread/read": {
          const thread = this.#thread(params);
          const turns = new Map<string, { id: string; status?: string; startedAt?: number; items: ThreadItem[] }>();
          if (isRecord(params) && params.includeTurns === true && this.options.history?.read) {
            await Effect.runPromise(this.options.history.read({ threadId: thread.id, items: "full" }, (fragment) =>
              Effect.sync(() => {
                const turn = turns.get(fragment.turnId) ?? { id: fragment.turnId, items: [] };
                if (fragment.status) turn.status = fragment.status;
                if (fragment.startedAt !== undefined) turn.startedAt = fragment.startedAt;
                turn.items.push(...fragment.items);
                turns.set(fragment.turnId, turn);
                return true;
              }),
            ));
          }
          response = { thread: { id: thread.id, turns: [...turns.values()] } };
          break;
        }
        case "turn/start": {
          const thread = this.#thread(params);
          if (thread.turn) throw new Error("Engine thread is already running.");
          const model = getString(params, "model");
          if (model) {
            if (!this.options.models.includes(model)) throw new Error("Engine model is not configured.");
            thread.model = model;
          }
          const input = getArray(params, "input");
          if (input.some((part) => !isRecord(part) || part.type !== "text")) throw new Error("Engine currently accepts text input only.");
          const text = input.flatMap((part) => isRecord(part) && part.type === "text" && typeof part.text === "string" ? [part.text] : []).join("\n");
          if (!text) throw new Error("Engine requires text input.");
          thread.messages.push({ role: "user", content: text });
          const id = getString(params, "clientTurnId") ?? getString(params, "clientUserMessageId") ?? randomUUID();
          const abort = new AbortController();
          thread.turn = {
            id, abort, startedAt: Date.now() / 1_000,
            items: [{ id: `${id}:user`, type: "userMessage", content: [{ type: "text", text }], engineMessages: [{ role: "user", content: text }] }],
          };
          this.#event(thread, "turn/started", { turn: { id, status: "inProgress" } });
          void this.#run(thread, id, abort).catch(async (cause: unknown) => {
            if (!abort.signal.aborted) this.#event(thread, "error", { error: { message: cause instanceof Error ? cause.message : String(cause) }, willRetry: false }, id);
            await this.#finish(thread, id, abort.signal.aborted ? "interrupted" : "failed");
          });
          response = { turn: { id, status: "inProgress" }, turnId: id };
          break;
        }
        case "turn/interrupt": {
          const thread = this.#thread(params);
          thread.turn?.abort.abort();
          response = {};
          break;
        }
        default: throw new Error(`Engine does not support ${method}.`);
      }
      return decoder(response);
    });
  }

  #thread(params: unknown): EngineThread {
    const id = getString(params, "threadId");
    const thread = id ? this.#threads.get(id) : undefined;
    if (!thread) throw new Error("Unknown Engine thread.");
    return thread;
  }

  #systemMessages(params: unknown): JsonValue[] {
    const skills = this.options.skills ?? {};
    const candidates = Object.fromEntries(Object.entries(skills).map(([name, skill]) =>
      [name, [skill.version, skill.dependencies] as [string, Record<string, string>]],
    ));
    const ordered = validateInstalledSkills(candidates);
    const instructions = getString(params, "developerInstructions");
    return [
      ...(instructions ? [{ role: "system", content: instructions }] : []),
      ...ordered.map((name) => ({ role: "system", content: skills[name]!.instructions })),
    ];
  }

  #setTools(thread: EngineThread, declarations: unknown[]): void {
    const add = (tool: unknown, namespace: string | null) => {
      const name = getString(tool, "name");
      const schema = getRecord(tool, "inputSchema");
      if (!name || !schema) return;
      const key = `tool_${thread.tools.length}`;
      thread.toolRoutes.set(key, { namespace, tool: name });
      const description = getString(tool, "description");
      thread.tools.push({
        contract_version: toolContractVersion(), schema_version: `${key}.v1`, name: key,
        description: `${namespace ? namespace + "." : ""}${name}${description ? ": " + description : ""}`,
        input_schema: schema as JsonValue, required_capability: "openbot.tool",
        timeout_ms: 120_000, effect: "external_effect", idempotency: "not_guaranteed",
      });
    };
    for (const declaration of declarations) {
      if (getString(declaration, "type") === "namespace") {
        const namespace = getString(declaration, "name");
        if (namespace) for (const tool of getArray(declaration, "tools")) add(tool, namespace);
      } else add(declaration, null);
    }
  }

  #event(thread: EngineThread, method: string, params: Record<string, unknown>, turnId = thread.turn?.id): void {
    this.emit("notification", { method, params: { threadId: thread.id, ...(turnId ? { turnId } : {}), ...params } });
  }

  async #finish(thread: EngineThread, id: string, status: string): Promise<void> {
    const turn = thread.turn;
    if (turn?.id !== id) return;
    const append = this.options.history?.append;
    if (thread.persist && append) {
      try {
        await Effect.runPromise(append(thread.id, {
          turnId: id, startedAt: turn.startedAt, status, items: turn.items, complete: true,
        }));
      } catch {
        this.emit("diagnostic", "Não foi possível salvar o histórico da Engine.");
      }
    }
    if (thread.turn !== turn) return;
    this.#event(thread, "turn/completed", { turn: { id, status } }, id);
    delete thread.turn;
  }

  // The binding currently cancels the native stream when its iterator closes.
  // A pending native read completes before the next abort check can run.
  async #run(thread: EngineThread, id: string, abort: AbortController): Promise<void> {
    const route = this.options.resolveModel?.(thread.model);
    const key = route?.apiKey ?? this.options.apiKey;
    const settings: OpenAiCompatibleSettings = {
      base_url: route?.baseUrl ?? this.options.baseUrl,
      ...(key ? { api_key: key } : {}),
      ...(route?.headers ? { headers: route.headers } : {}),
    };
    const model = route?.model ?? thread.model;
    const runId = `${thread.id}:${id}`;
    const lifecycle = transitionRun(createRun({
      contract_version: 1, run_id: runId, idempotency_key: id,
      thread_id: thread.id, turn_id: id, provider: "engine", model,
      capabilities: ["openbot.tool"],
    }), "running");
    let loop = startModelToolLoop(runId, id);
    for (let round = 0; round < loop.settings.max_model_turns; round++) {
      const events: ChatEvent[] = [];
      const itemId = `${id}:message:${round}`;
      let text = "";
      for await (const event of this.stream(settings, { contract_version: chatContractVersion(), model, messages: thread.messages, ...(thread.tools.length ? { tools: toolChatDefinitions(thread.tools) } : {}) })) {
        if (abort.signal.aborted) break;
        events.push(event);
        if (event.type === "text_delta" && typeof event.text === "string") {
          if (!text) this.#event(thread, "item/started", { item: { id: itemId, type: "agentMessage", text: "", phase: "final_answer" } }, id);
          text += event.text;
          this.#event(thread, "item/agentMessage/delta", { itemId, delta: event.text }, id);
        } else if (event.type === "reasoning_delta" && typeof event.text === "string") {
          this.#event(thread, "item/reasoning/summaryTextDelta", { itemId: `${id}:reasoning:${round}`, delta: event.text, summaryIndex: 0 }, id);
        }
      }
      if (abort.signal.aborted) { await this.#finish(thread, id, "interrupted"); return; }
      const completion = assembleTurn({ turn_id: `${id}:${round}` }, events);
      if (text) {
        const item: ThreadItem = { id: itemId, type: "agentMessage", text, phase: completion.tool_calls.length ? "commentary" : "final_answer" };
        thread.turn?.items.push(item);
        this.#event(thread, "item/completed", { item }, id);
      }
      // Rust validates arguments and capabilities before any host tool request.
      // The OpenBot router retains responsibility for interactive approvals.
      const dispatch = prepareToolDispatch(lifecycle, completion, thread.tools);
      if (dispatch.decisions.some((decision) => decision.decision !== "invoke")) {
        throw new Error("Engine denied a tool call.");
      }
      const transition = acceptModelTurn(loop, completion, dispatch);
      loop = transition.state;
      const calls = completion.tool_calls;
      if (transition.action.action === "complete") {
        const message = { role: "assistant", content: completion.content };
        thread.messages.push(message);
        const item = thread.turn?.items.at(-1);
        if (item && item.id === itemId) item.engineMessages = [message];
        else thread.turn?.items.push({ id: itemId, type: "agentMessage", text: completion.content, phase: "final_answer", engineMessages: [message] });
        await this.#finish(thread, id, "completed");
        return;
      }
      if (transition.action.action !== "execute_tools") throw new Error("Engine stopped the tool loop.");
      const wireCalls: JsonValue[] = [];
      const results: JsonValue[] = [];
      for (const call of calls) {
        const callId = getString(call, "id");
        const name = getString(call, "name");
        const args = getRecord(call, "arguments");
        const route = name ? thread.toolRoutes.get(name) : undefined;
        if (!callId || !name || !route || !args || !("value" in args)) throw new Error("Engine returned an invalid or unknown tool call.");
        const value = args.value as JsonValue;
        wireCalls.push({ id: callId, type: "function", function: { name, arguments: JSON.stringify(value) } });
        this.#event(thread, "item/started", { item: { id: callId, type: "dynamicToolCall", tool: route.tool, arguments: value, status: "inProgress" } }, id);
        const result = await Effect.runPromise(this.#requests.call("item/tool/call", { threadId: thread.id, turnId: id, callId, ...route, arguments: value }, abort.signal));
        const content = getArray(result, "contentItems").flatMap((part) => isRecord(part) && part.type === "inputText" && typeof part.text === "string" ? [part.text] : []).join("\n");
        const succeeded = isRecord(result) && result.success === true;
        const toolResult: ToolResult = {
          contract_version: toolResultContractVersion(), run_id: runId, turn_id: id,
          call_id: callId, tool_name: name, status: succeeded ? "succeeded" : "failed",
          effect_state: succeeded ? "applied" : "unknown", parts: [{ type: "text", text: content || "(empty result)" }],
        };
        const submitted = submitToolResult(loop, toolResult);
        loop = submitted.state;
        if (submitted.action.action === "recovery_required") {
          throw new Error("The tool outcome is uncertain; recovery is required before continuing.");
        }
        results.push(toolResultToChatMessage(toolResult));
        const item: ThreadItem = { id: callId, type: "dynamicToolCall", tool: route.tool, arguments: value, status: isRecord(result) && result.success === true ? "completed" : "failed", result: content };
        thread.turn?.items.push(item);
        this.#event(thread, "item/completed", { item }, id);
      }
      const messages: JsonValue[] = [{ role: "assistant", content: completion.content || null, tool_calls: wireCalls }, ...results];
      thread.messages.push(...messages);
      const last = thread.turn?.items.at(-1);
      if (last) last.engineMessages = messages;
    }
    throw new Error("Engine exceeded the model turn limit.");
  }
}
