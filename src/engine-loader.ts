import { join } from "node:path";
import { spawn } from "node:child_process";
import { pathToFileURL } from "node:url";
import { ENGINE_CHAT_CONTRACT_VERSION, engineSetupHint, resolveEngine, type ResolvedEngine } from "./engine-path.js";

/**
 * The slice of the Engine TypeScript binding the Bot actually uses, declared
 * structurally so the published Bot does not need the Engine sources to
 * build. Compatibility with the real binding is asserted at typecheck time
 * in engine-binding.contract.ts against the sibling Engine checkout.
 */
export interface EngineChatSettings {
  base_url: string;
  api_key?: string;
}

export interface EngineChatRequest {
  contract_version: number;
  model: string;
  messages: { role: string; content: string }[];
}

export interface EngineChatEvent {
  contract_version: number;
  type: string;
  text?: unknown;
  [key: string]: unknown;
}

export interface EngineContractSnapshot {
  contract_version: number;
  chat: number;
  embeddings: number;
  reranking: number;
  runs: number;
  verification: number;
  tools: number;
  tool_dispatch: number;
  tool_policy: number;
  model_tool_loop: number;
  tool_result: number;
}

export interface EngineBinding {
  chatContractVersion(): number;
  chatStream(
    settings: EngineChatSettings,
    request: EngineChatRequest,
  ): AsyncIterable<EngineChatEvent>;
  /** Snapshot de contratos da Engine; ausente em bindings antigos. */
  engineContractSnapshot?: () => EngineContractSnapshot;
  assembleTurn?: HostEngine["assembleTurn"];
  fallbackChatStream?: HostEngine["fallbackChatStream"];
  embed?: HostEngine["embed"];
  transcribeEphemeral?: HostEngine["transcribeEphemeral"];
  transcriptionContractVersion?: () => number;
  embeddingContractVersion?: () => number;
  sqliteLedgerBackupOnline?: HostEngine["sqliteLedgerBackupOnline"];
  sqliteLedgerVerifyBackup?: HostEngine["sqliteLedgerVerifyBackup"];
  sqliteLedgerRestore?: HostEngine["sqliteLedgerRestore"];
}

/** Snapshot da Engine quando o binding oferece; null em binding antigo. */
export function engineSnapshot(binding: Partial<EngineBinding>): EngineContractSnapshot | null {
  try {
    return typeof binding.engineContractSnapshot === "function"
      ? binding.engineContractSnapshot() : null;
  } catch { return null; }
}

export interface LoadedHostEngine {
  binding: HostEngine;
  resolved: ResolvedEngine;
}

export interface LoadedEngine {
  binding: EngineBinding;
  resolved: ResolvedEngine;
}

/**
 * Load the compiled Engine binding from the resolved checkout. Types come
 * from the sibling Engine sources at typecheck time (see tsconfig paths);
 * at runtime the native binding is imported from disk because the Engine is
 * not published to npm yet.
 */
export async function loadEngine(
  env: NodeJS.ProcessEnv = process.env,
  root?: string,
): Promise<LoadedEngine> {
  const resolved = resolveEngine(env, root);
  if (!resolved || !resolved.built) {
    throw new Error(engineSetupHint(resolved));
  }
  const entry = pathToFileURL(join(resolved.bindingDir, "dist", "index.js")).href;
  const binding = (await import(entry)) as Partial<EngineBinding>;
  if (typeof binding.chatStream !== "function" || typeof binding.chatContractVersion !== "function") {
    throw new Error(
      `Engine binding at ${resolved.bindingDir} does not expose chatStream/chatContractVersion. ` +
        "Rebuild the binding in the sibling Engine checkout (../engine/bindings/typescript).",
    );
  }
  const expected = ENGINE_CHAT_CONTRACT_VERSION;
  const snapshot = engineSnapshot(binding);
  if ((snapshot ? snapshot.chat : binding.chatContractVersion()) !== expected) {
    throw new Error("Engine chat contract version mismatch. Rebuild the sibling Engine checkout.");
  }
  return { binding: binding as EngineBinding, resolved };
}

/** Versions of the independent Engine contracts used by the host. */
export const HOST_CONTRACT_VERSIONS = {
  runContractVersion: 1,
  toolContractVersion: 1,
  toolPolicyContractVersion: 1,
  toolResultContractVersion: 2,
  modelToolLoopContractVersion: 3,
} as const;

export function validateHostVersions(binding: Partial<HostEngine>): void {
  // Preferir o snapshot da Engine; funções de versão são o fallback.
  const snapshot = engineSnapshot(binding as Partial<EngineBinding>);
  if (snapshot) {
    const fromSnapshot: Record<string, number> = {
      runContractVersion: snapshot.runs,
      toolContractVersion: snapshot.tools,
      toolPolicyContractVersion: snapshot.tool_policy,
      toolResultContractVersion: snapshot.tool_result,
      modelToolLoopContractVersion: snapshot.model_tool_loop,
    };
    for (const [name, expected] of Object.entries(HOST_CONTRACT_VERSIONS))
      if (fromSnapshot[name] !== expected)
        throw new Error(`Contrato da Engine incompatível: ${name}. Reconstrua o checkout irmão da Engine.`);
    return;
  }
  for (const [name, expected] of Object.entries(HOST_CONTRACT_VERSIONS)) {
    const version = binding[name as keyof typeof HOST_CONTRACT_VERSIONS];
    if (typeof version !== "function" || version() !== expected) {
      throw new Error(`Contrato da Engine incompatível: ${name}. Reconstrua o checkout irmão da Engine.`);
    }
  }
}

/** Load and validate the additional contract required by channel hosts. */
export async function loadHostEngine(env: NodeJS.ProcessEnv = process.env, root?: string): Promise<LoadedHostEngine> {
  const loaded = await loadEngine(env, root);
  const host = loaded.binding as Partial<HostEngine>;
  const entry = pathToFileURL(join(loaded.resolved.bindingDir, "dist", "index.js")).href;
  const required = ["assembleTurn", "runContractVersion", "createRun", "transitionRun",
    "toolContractVersion", "toolPolicyContractVersion", "toolResultContractVersion", "modelToolLoopContractVersion",
    "toolChatDefinitions", "validateToolResultOutput", "toolResultToChatMessage",
    "startModelToolLoop", "acceptModelTurn", "submitToolResult", "recoverModelToolLoop",
    "cancelModelToolLoop", "reconcileToolResult", "sqliteToolPolicySave", "sqliteToolPolicyAuthorize",
    "sqliteToolPolicyRecordApproval", "engineContractSnapshot", "fallbackChatStream",
    "embed", "transcribeEphemeral", "llamaServerModels", "llamaServerHealth",
    "layaHealth", "decisionEvaluate", "nativeChatStream"] as const;
  if (required.some((name) => typeof host[name] !== "function")) {
    throw new Error("Engine binding lacks the host runtime contract. Rebuild the sibling Engine checkout.");
  }
  validateHostVersions(host);
  const bindingHost = host as HostEngine;
  // Node and the native binding may link different SQLite libraries. On Unix
  // their independent lock bookkeeping is unsafe inside one process.
  const policyCall = <T>(method: string, args: unknown[]): Promise<T> => new Promise((resolve, reject) => {
    const program = `
      const chunks = [];
      for await (const chunk of process.stdin) chunks.push(chunk);
      try {
        const args = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        const binding = await import(process.argv[1]);
        const result = await binding[process.argv[2]](...args);
        process.stdout.write(JSON.stringify({ result }));
      } catch {
        process.stdout.write(JSON.stringify({ error: true }));
        process.exitCode = 1;
      }
    `;
    const child = spawn(process.versions.bun ? "node" : process.execPath, ["--input-type=module", "-e", program, entry, method],
      { stdio: ["pipe", "pipe", "pipe"], env: Object.fromEntries(
        ["PATH", "SystemRoot", "WINDIR", "TEMP", "TMP", "HOME"].flatMap((key) =>
          process.env[key] ? [[key, process.env[key]!]] : [])) });
    const timeout = setTimeout(() => child.kill("SIGKILL"), 30_000);
    timeout.unref();
    let output = "";
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => { output += chunk; if (output.length > 16_000_000) child.kill(); });
    child.stderr.resume();
    child.on("error", reject);
    child.on("close", (code) => {
      clearTimeout(timeout);
      try {
        const value = JSON.parse(output) as { result: T; error?: boolean };
        if (code !== 0 || value.error) throw new Error("Falha na política durável da Engine");
        resolve(value.result);
      } catch { reject(new Error("Falha na política durável da Engine")); }
    });
    child.stdin.on("error", () => {});
    child.stdin.end(JSON.stringify(args));
  });
  return { binding: { ...bindingHost,
    sqliteToolPolicySave: (...args) => policyCall("sqliteToolPolicySave", args),
    sqliteToolPolicyAuthorize: (...args) => policyCall("sqliteToolPolicyAuthorize", args),
    sqliteToolPolicyRecordApproval: (...args) => policyCall("sqliteToolPolicyRecordApproval", args),
    // Eventos de conversa gravam no mesmo SQLite: mesmo isolamento.
    sqliteConversationAppendEvent: (...args) => policyCall("sqliteConversationAppendEvent", args),
  }, resolved: loaded.resolved };
}

/** Native runtime operations used by the channel host. */
export type HostEngine = Pick<typeof import("./engine-contract.js"),
  | "chatContractVersion" | "chatStream" | "assembleTurn"
  | "runContractVersion" | "createRun" | "transitionRun"
  | "toolContractVersion" | "toolPolicyContractVersion" | "toolResultContractVersion" | "modelToolLoopContractVersion"
  | "toolChatDefinitions" | "validateToolResultOutput" | "toolResultToChatMessage"
  | "startModelToolLoop" | "acceptModelTurn" | "submitToolResult"
  | "recoverModelToolLoop" | "cancelModelToolLoop" | "reconcileToolResult"
  | "sqliteToolPolicySave" | "sqliteToolPolicyAuthorize" | "sqliteToolPolicyRecordApproval"
  | "engineContractSnapshot" | "fallbackChatStream" | "embed" | "transcribeEphemeral"
  | "transcriptionContractVersion" | "embeddingContractVersion"
  | "sqliteLedgerBackupOnline" | "sqliteLedgerVerifyBackup" | "sqliteLedgerRestore"
  | "validateConversationEvent" | "sqliteConversationAppendEvent" | "conversationEventContractVersion"
  | "llamaServerModels" | "llamaServerHealth" | "layaHealth" | "decisionEvaluate"
  | "nativeChatStream"
>;

/** Fatia da Engine que o painel usa sob demanda (detecção/health/decisão). */
export type PanelEngine = Pick<typeof import("./engine-contract.js"),
  "llamaServerModels" | "llamaServerHealth" | "layaHealth" | "decisionEvaluate">;

/**
 * Carrega só o necessário para o painel, sem exigir o contrato inteiro do
 * host. Erro honesto quando o binding irmão não existe ou não expõe as
 * funções: o painel mostra a falha em vez de fingir indisponibilidade.
 */
export async function loadPanelEngine(
  env: NodeJS.ProcessEnv = process.env, root?: string,
): Promise<PanelEngine> {
  const loaded = await loadEngine(env, root);
  const binding = loaded.binding as Partial<PanelEngine>;
  const required = ["llamaServerModels", "llamaServerHealth", "layaHealth",
    "decisionEvaluate"] as const;
  if (required.some((name) => typeof binding[name] !== "function"))
    throw new Error(
      "Engine binding lacks llamaServerModels/llamaServerHealth/layaHealth/" +
      "decisionEvaluate. Rebuild the sibling Engine checkout (../engine/bindings/typescript).");
  return binding as PanelEngine;
}
