import { existsSync, readFileSync, readdirSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { readEnginePin as readPin, preparedEngineDir, preparedManifest } from "../scripts/engine-config.mjs";
export { preparedEngineDir, userDataDir } from "../scripts/engine-config.mjs";
export type { EnginePin } from "../scripts/engine-config.mjs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Where the Vectora Engine (Rust core + TypeScript binding) is found.
 *
 * The Engine is not published to Cargo/npm yet, so the Bot consumes it from a
 * Git checkout. Resolution order:
 *   1. VECTORA_ENGINE_PATH override (Engine repo root or binding directory)
 *   2. bundled node_modules/@vectora/engine (standalone package)
 *   3. sibling checkout ../engine (source development only)
 *   4. Engine prepared by the postinstall in the user data directory
 *
 * When the Engine is published, this collapses to a normal registry
 * dependency and the postinstall goes away.
 */

/** Package root: parent of src/ in dev, parent of dist/ when installed. */
export function packageRoot(fromUrl: string = import.meta.url): string {
  return resolve(dirname(fileURLToPath(fromUrl)), "..");
}

export function readEnginePin(root: string = packageRoot()) {
  return readPin(root);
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
  // Installed standalone packages always prefer their own native binding.
  const bundled = join(root, "node_modules", "@vectora", "engine");
  candidates.push({ source: "bundled", root: bundled, bindingDir: bundled });
  if (existsSync(join(root, ".git"))) {
    const sibling = resolve(root, "..", "engine");
    candidates.push({ source: "sibling", root: sibling, bindingDir: join(sibling, pin.bindingPath) });
  }
  const prepared = preparedEngineDir(env, platform, home);
  candidates.push({ source: "prepared", root: prepared, bindingDir: join(prepared, pin.bindingPath) });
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
  problem?: string;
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
      if (candidate.source === "prepared") {
        const pin = readEnginePin(root);
        const requested = env.VECTORA_ENGINE_REF?.trim() || pin.revision;
        const repository = env.VECTORA_ENGINE_REPO?.trim() || pin.repository;
        try {
          const manifest = JSON.parse(readFileSync(preparedManifest(candidate.root), "utf8")) as {
            revision: string; requested: string; repository: string; chatContractVersion: number;
          };
          const head = spawnSync("git", ["-C", candidate.root, "rev-parse", "HEAD"], { encoding: "utf8" });
          if (manifest.requested !== requested || manifest.repository !== repository ||
              manifest.chatContractVersion !== pin.chatContractVersion ||
              head.status !== 0 || head.stdout.trim() !== manifest.revision ||
              spawnSync("git", ["-C", candidate.root, "status", "--porcelain"], { encoding: "utf8" }).stdout?.trim() !== "" ||
              (/^[a-f0-9]{40}$/.test(requested) && manifest.revision !== requested)) {
            throw new Error("Engine revision or contract does not match the prepared manifest");
          }
        } catch {
          return { ...candidate, built: false, problem: "Prepared Engine is missing or does not match the pin" };
        }
      }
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
  if (resolved.problem) return resolved.problem + ". Run vectora-bot setup-engine.";
  return `Vectora Engine binding is not built at ${resolved.bindingDir}. ` +
    "Run `vectora-bot setup-engine` to clone and build it, or build the binding " +
    "in that checkout (npm install && npm run build in bindings/typescript).";
}
