import { existsSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Where the Vectora Engine (Rust core + TypeScript binding) is found.
 *
 * The Engine is not published to Cargo/npm yet, so the Bot consumes it the
 * same way the Vectora desktop does: as a library from the sibling checkout
 * `../engine`, declared as a path dependency
 * (`file:../engine/bindings/typescript`) in package.json. Nothing is cloned
 * or built at install time. Resolution order:
 *   1. VECTORA_ENGINE_PATH override (Engine repo root or binding directory)
 *   2. sibling checkout ../engine
 *   3. bundled node_modules/@vectora-ai/engine (standalone package)
 *
 * The compatible Engine revision is pinned in CI
 * (.github/workflows/ci.yml) and in the Dockerfile; Bruno Soares owns
 * updating that SHA when Engine main passes binding and runtime conformance
 * tests. When the Engine is published, this collapses to a normal registry
 * dependency.
 */

/** Chat contract version this Bot speaks; asserted against the binding. */
export const ENGINE_CHAT_CONTRACT_VERSION = 1;

const BINDING_PATH = join("bindings", "typescript");

/** Package root: parent of src/ in dev, parent of dist/ when installed. */
export function packageRoot(fromUrl: string = import.meta.url): string {
  return resolve(dirname(fileURLToPath(fromUrl)), "..");
}

/** Expected sibling Engine checkout for a Bot package root. */
export function siblingEngineRoot(root: string = packageRoot()): string {
  return resolve(root, "..", "engine");
}

export type EngineSource = "override" | "sibling" | "bundled";

export interface EngineCandidate {
  source: EngineSource;
  /** Engine repository root (or package root for the bundled binding). */
  root: string;
  /** Directory containing the @vectora-ai/engine package. */
  bindingDir: string;
}

/** Accept either the Engine repo root or the binding directory itself. */
function bindingDirFor(engineRoot: string): string {
  return existsSync(join(engineRoot, BINDING_PATH, "package.json"))
    ? join(engineRoot, BINDING_PATH)
    : engineRoot;
}

export function engineCandidates(
  env: NodeJS.ProcessEnv = process.env,
  root: string = packageRoot(),
): EngineCandidate[] {
  const candidates: EngineCandidate[] = [];
  const override = env.VECTORA_ENGINE_PATH?.trim();
  if (override) {
    const resolved = resolve(override);
    candidates.push({ source: "override", root: resolved, bindingDir: bindingDirFor(resolved) });
  }
  const sibling = siblingEngineRoot(root);
  candidates.push({ source: "sibling", root: sibling, bindingDir: bindingDirFor(sibling) });
  // Standalone packages carry their own native binding.
  const bundled = join(root, "node_modules", "@vectora-ai", "engine");
  candidates.push({ source: "bundled", root: bundled, bindingDir: bundled });
  return candidates;
}

export function isBindingBuilt(bindingDir: string): boolean {
  if (!existsSync(join(bindingDir, "package.json")) || !existsSync(join(bindingDir, "dist", "index.js"))) {
    return false;
  }
  try {
    return readdirSync(join(bindingDir, "native")).some((name) =>
      name.endsWith(`.${process.platform}-${process.arch}.node`) ||
      name.includes(`.${process.platform}-${process.arch}-`) && name.endsWith(".node"));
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
): ResolvedEngine | null {
  for (const candidate of engineCandidates(env, root)) {
    if (existsSync(join(candidate.bindingDir, "package.json"))) {
      return { ...candidate, built: isBindingBuilt(candidate.bindingDir) };
    }
  }
  return null;
}

export function engineSetupHint(
  resolved: ResolvedEngine | null,
  root: string = packageRoot(),
): string {
  const sibling = siblingEngineRoot(root);
  if (!resolved) {
    return `Vectora Engine not found. Clone it beside the Bot at ${sibling} ` +
      "(git clone https://github.com/vectora-workspace-ai/engine.git ../engine), " +
      "build its TypeScript binding " +
      "(npm --prefix ../engine/bindings/typescript install --ignore-scripts && " +
      "npm --prefix ../engine/bindings/typescript run build; requires Rust/Cargo " +
      "and protoc), or set VECTORA_ENGINE_PATH to an Engine checkout. " +
      "The Bot never clones or builds the Engine at install time.";
  }
  return `Vectora Engine binding is not built at ${resolved.bindingDir}. ` +
    "Build it in that checkout (npm install --ignore-scripts && npm run build " +
    "in bindings/typescript; requires Rust/Cargo and protoc), or point " +
    "VECTORA_ENGINE_PATH at a built Engine checkout.";
}
