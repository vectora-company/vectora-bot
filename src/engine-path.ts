import { existsSync, readFileSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Where the Vectora Engine (Rust core + TypeScript binding) is found.
 *
 * The Engine is not published to Cargo/npm yet, so the Bot consumes it from a
 * Git checkout. Resolution order:
 *   1. VECTORA_ENGINE_PATH override (Engine repo root or binding directory)
 *   2. sibling checkout ../engine (development layout)
 *   3. Engine prepared by the postinstall in the user data directory
 *   4. bundled node_modules/@vectora/engine (standalone package)
 *
 * When the Engine is published, this collapses to a normal registry
 * dependency and the postinstall goes away.
 */

export interface EnginePin {
  repository: string;
  revision: string;
  bindingPath: string;
}

/** Package root: parent of src/ in dev, parent of dist/ when installed. */
export function packageRoot(fromUrl: string = import.meta.url): string {
  return resolve(dirname(fileURLToPath(fromUrl)), "..");
}

export function readEnginePin(root: string = packageRoot()): EnginePin {
  const parsed = JSON.parse(readFileSync(join(root, "engine.json"), "utf8")) as Partial<EnginePin>;
  if (!parsed.repository || !parsed.revision || !parsed.bindingPath) {
    throw new Error("engine.json is missing repository, revision or bindingPath");
  }
  return { repository: parsed.repository, revision: parsed.revision, bindingPath: parsed.bindingPath };
}

/** Per-user data directory, following each OS convention. */
export function userDataDir(
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
  home: string = homedir(),
): string {
  if (platform === "win32") {
    return env.LOCALAPPDATA?.trim() || join(home, "AppData", "Local");
  }
  if (platform === "darwin") {
    return join(home, "Library", "Application Support");
  }
  return env.XDG_DATA_HOME?.trim() || join(home, ".local", "share");
}

/** Clone root the postinstall prepares for globally installed Bots. */
export function preparedEngineDir(
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
  home: string = homedir(),
): string {
  const override = env.VECTORA_ENGINE_HOME?.trim();
  if (override) return resolve(override);
  return join(userDataDir(env, platform, home), "vectora-bot", "engine");
}

export type EngineSource = "override" | "sibling" | "prepared" | "bundled";

export interface EngineCandidate {
  source: EngineSource;
  /** Engine repository root (or package root for the bundled binding). */
  root: string;
  /** Directory containing the @vectora/engine package. */
  bindingDir: string;
}

export function engineCandidates(
  env: NodeJS.ProcessEnv = process.env,
  root: string = packageRoot(),
  platform: NodeJS.Platform = process.platform,
  home: string = homedir(),
): EngineCandidate[] {
  const pin = readEnginePin(root);
  const candidates: EngineCandidate[] = [];
  const override = env.VECTORA_ENGINE_PATH?.trim();
  if (override) {
    const resolved = resolve(override);
    candidates.push({
      source: "override",
      root: resolved,
      // Accept either the Engine repo root or the binding directory itself.
      bindingDir: existsSync(join(resolved, pin.bindingPath, "package.json"))
        ? join(resolved, pin.bindingPath)
        : resolved,
    });
  }
  const sibling = resolve(root, "..", "engine");
  candidates.push({ source: "sibling", root: sibling, bindingDir: join(sibling, pin.bindingPath) });
  const prepared = preparedEngineDir(env, platform, home);
  candidates.push({ source: "prepared", root: prepared, bindingDir: join(prepared, pin.bindingPath) });
  const bundled = join(root, "node_modules", "@vectora", "engine");
  candidates.push({ source: "bundled", root: bundled, bindingDir: bundled });
  return candidates;
}

export function isBindingBuilt(bindingDir: string): boolean {
  if (!existsSync(join(bindingDir, "package.json")) || !existsSync(join(bindingDir, "dist", "index.js"))) {
    return false;
  }
  try {
    return readdirSync(join(bindingDir, "native")).some((name) => name.endsWith(".node"));
  } catch {
    return false;
  }
}

export interface ResolvedEngine extends EngineCandidate {
  built: boolean;
}

/**
 * Pick the first candidate that exists. An existing but unbuilt candidate is
 * reported as such instead of silently falling through, so a broken setup
 * fails with a clear message.
 */
export function resolveEngine(
  env: NodeJS.ProcessEnv = process.env,
  root: string = packageRoot(),
  platform: NodeJS.Platform = process.platform,
  home: string = homedir(),
): ResolvedEngine | null {
  for (const candidate of engineCandidates(env, root, platform, home)) {
    if (existsSync(join(candidate.bindingDir, "package.json"))) {
      return { ...candidate, built: isBindingBuilt(candidate.bindingDir) };
    }
  }
  return null;
}

export function engineSetupHint(resolved: ResolvedEngine | null): string {
  if (!resolved) {
    return "Vectora Engine not found. Reinstall the Bot (its postinstall prepares the Engine), " +
      "run `vectora-bot setup-engine`, or set VECTORA_ENGINE_PATH to an Engine checkout.";
  }
  return `Vectora Engine binding is not built at ${resolved.bindingDir}. ` +
    "Run `vectora-bot setup-engine` to clone and build it, or build the binding " +
    "in that checkout (npm install && npm run build in bindings/typescript).";
}
