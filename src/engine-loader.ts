import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { engineSetupHint, readEnginePin, resolveEngine, type ResolvedEngine } from "./engine-path.js";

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

export interface EngineBinding {
  chatContractVersion(): number;
  chatStream(
    settings: EngineChatSettings,
    request: EngineChatRequest,
  ): AsyncIterable<EngineChatEvent>;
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
        "Run `vectora-bot setup-engine` to rebuild the pinned Engine revision.",
    );
  }
  const expected = readEnginePin(root).chatContractVersion;
  if (binding.chatContractVersion() !== expected) {
    throw new Error("Engine chat contract does not match engine.json. Rebuild the pinned Engine.");
  }
  return { binding: binding as EngineBinding, resolved };
}
