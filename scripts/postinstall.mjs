#!/usr/bin/env node
/**
 * Prepare the Vectora Engine for a globally installed Vectora Bot.
 *
 * The Engine (Rust core + TypeScript binding) is not published to Cargo/npm
 * yet, so installing the Bot clones the pinned Engine revision into the
 * per-user data directory and builds the native binding there:
 *
 *   Linux:   $XDG_DATA_HOME/vectora-bot/engine   (~/.local/share/...)
 *   macOS:   ~/Library/Application Support/vectora-bot/engine
 *   Windows: %LOCALAPPDATA%\vectora-bot\engine
 *
 * Overrides: VECTORA_ENGINE_HOME (clone root), VECTORA_ENGINE_REPO,
 * VECTORA_ENGINE_REF, VECTORA_ENGINE_SKIP_POSTINSTALL=1,
 * VECTORA_ENGINE_POSTINSTALL_DRY_RUN=1.
 *
 * Once the Engine is published, @vectora/engine becomes a normal registry
 * dependency and this script is removed.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const packageRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");

export function readEnginePin(root = packageRoot) {
  const pin = JSON.parse(readFileSync(join(root, "engine.json"), "utf8"));
  if (!pin.repository || !pin.revision || !pin.bindingPath) {
    throw new Error("engine.json is missing repository, revision or bindingPath");
  }
  return pin;
}

export function userDataDir(env = process.env, platform = process.platform, home = homedir()) {
  if (platform === "win32") return env.LOCALAPPDATA?.trim() || join(home, "AppData", "Local");
  if (platform === "darwin") return join(home, "Library", "Application Support");
  return env.XDG_DATA_HOME?.trim() || join(home, ".local", "share");
}

export function planSetup(env = process.env, options = {}) {
  const root = options.packageRoot ?? packageRoot;
  const pin = readEnginePin(root);
  const platform = options.platform ?? process.platform;
  const home = options.home ?? homedir();
  const target = env.VECTORA_ENGINE_HOME?.trim()
    ? resolve(env.VECTORA_ENGINE_HOME.trim())
    : join(userDataDir(env, platform, home), "vectora-bot", "engine");
  return {
    packageRoot: root,
    repository: env.VECTORA_ENGINE_REPO?.trim() || pin.repository,
    revision: env.VECTORA_ENGINE_REF?.trim() || pin.revision,
    bindingPath: pin.bindingPath,
    target,
    bindingDir: join(target, pin.bindingPath),
    // A source checkout has .git; developers use the sibling ../engine and
    // must not get a surprise clone/build on every install.
    skip: env.VECTORA_ENGINE_SKIP_POSTINSTALL === "1"
      ? "VECTORA_ENGINE_SKIP_POSTINSTALL=1"
      : existsSync(join(root, ".git")) && !options.force
        ? "source checkout (development uses the sibling ../engine)"
        : null,
    dryRun: env.VECTORA_ENGINE_POSTINSTALL_DRY_RUN === "1",
  };
}

function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    stdio: options.capture ? "pipe" : "inherit",
    encoding: "utf8",
    shell: process.platform === "win32",
    ...options.spawn,
  });
  if (result.error) throw new Error(`Failed to run ${command}: ${result.error.message}`);
  if (result.status !== 0) {
    const detail = options.capture ? `\n${result.stderr || result.stdout || ""}`.trimEnd() : "";
    throw new Error(`${command} ${args.join(" ")} failed with exit code ${result.status}${detail}`);
  }
  return (result.stdout ?? "").trim();
}

function checkPrerequisites(plan) {
  const missing = [];
  const hints = {
    git: "install Git (https://git-scm.com) so the Engine can be cloned",
    cargo: "install the Rust toolchain via rustup (https://rustup.rs); the Engine requires Rust 1.95+",
    rustc: "install the Rust toolchain via rustup (https://rustup.rs); the Engine requires Rust 1.95+",
    npm: "install Node.js 24+ (https://nodejs.org), which provides npm",
  };
  for (const tool of ["git", "cargo", "rustc", "npm"]) {
    const probe = spawnSync(tool, ["--version"], { stdio: "pipe", shell: process.platform === "win32" });
    if (probe.error || probe.status !== 0) missing.push(`  - ${tool}: ${hints[tool]}`);
  }
  if (missing.length) {
    throw new Error(
      "Vectora Bot postinstall cannot prepare the Engine; missing prerequisites:\n" +
        missing.join("\n") +
        "\nInstall them and run `vectora-bot setup-engine`, or point VECTORA_ENGINE_PATH " +
        "at an Engine checkout you built yourself.",
    );
  }
  const protoc = spawnSync("protoc", ["--version"], { stdio: "pipe", shell: process.platform === "win32" });
  if (protoc.error || protoc.status !== 0) {
    console.warn(
      "Vectora Bot: protoc not found. The current Engine binding does not require it, " +
        "but if the Rust build fails asking for protobuf-compiler, install it and re-run " +
        "`vectora-bot setup-engine`.",
    );
  }
  void plan;
}

function prepareClone(plan) {
  const git = (args, options) => run("git", args, options);
  if (existsSync(join(plan.target, ".git"))) {
    const dirty = git(["-C", plan.target, "status", "--porcelain"], { capture: true });
    const head = git(["-C", plan.target, "rev-parse", "HEAD"], { capture: true });
    if (dirty && head !== plan.revision) {
      throw new Error(
        `Engine checkout at ${plan.target} has local changes and is not at the pinned ` +
          `revision ${plan.revision}. Commit/stash them, move the directory away, or set ` +
          "VECTORA_ENGINE_HOME to another location, then run `vectora-bot setup-engine`.",
      );
    }
    if (head !== plan.revision) {
      console.log(`Vectora Bot: updating Engine checkout to ${plan.revision}`);
      git(["-C", plan.target, "fetch", "--depth", "1", "origin", plan.revision]);
      git(["-C", plan.target, "checkout", "--detach", "FETCH_HEAD"]);
    }
    return;
  }
  if (existsSync(plan.target)) {
    throw new Error(
      `${plan.target} exists but is not a Git checkout. Move it away or set ` +
        "VECTORA_ENGINE_HOME to another location, then run `vectora-bot setup-engine`.",
    );
  }
  console.log(`Vectora Bot: cloning Engine ${plan.revision} from ${plan.repository}`);
  console.log(`Vectora Bot: Engine will live at ${plan.target}`);
  mkdirSync(dirname(plan.target), { recursive: true });
  // Fetch only the pinned revision; the user's own Git credentials apply,
  // which is what makes this work while the Engine repo is private.
  git(["init", plan.target]);
  git(["-C", plan.target, "remote", "add", "origin", plan.repository]);
  git(["-C", plan.target, "fetch", "--depth", "1", "origin", plan.revision]);
  git(["-C", plan.target, "checkout", "--detach", "FETCH_HEAD"]);
}

function buildBinding(plan) {
  console.log("Vectora Bot: installing Engine binding dependencies");
  run("npm", ["install", "--ignore-scripts", "--no-audit", "--no-fund"], {
    spawn: { cwd: plan.bindingDir },
  });
  console.log("Vectora Bot: building the Engine native binding (Rust, release; this can take a while)");
  run("npm", ["run", "build"], { spawn: { cwd: plan.bindingDir } });
  const check = run(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `const engine = await import(${JSON.stringify(join(plan.bindingDir, "dist", "index.js"))});` +
        "if (typeof engine.chatStream !== 'function') process.exit(1);" +
        "console.log(engine.chatContractVersion());",
    ],
    { capture: true },
  );
  console.log(`Vectora Bot: Engine binding ready (chat contract ${check}) at ${plan.bindingDir}`);
  writeFileSync(
    join(dirname(plan.target), "engine-prepared.json"),
    JSON.stringify({ revision: plan.revision, repository: plan.repository, preparedAt: new Date().toISOString() }, null, 2) + "\n",
  );
}

export function setupEngine(env = process.env, options = {}) {
  const plan = planSetup(env, options);
  if (plan.skip) {
    console.log(`Vectora Bot: skipping Engine setup (${plan.skip}).`);
    return plan;
  }
  if (plan.dryRun) {
    console.log(`Vectora Bot: dry run; would clone ${plan.repository}@${plan.revision} into ${plan.target} and build ${plan.bindingDir}.`);
    return plan;
  }
  checkPrerequisites(plan);
  prepareClone(plan);
  buildBinding(plan);
  return plan;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    setupEngine(process.env, { force: process.argv.includes("--force") });
  } catch (error) {
    console.error(error instanceof Error ? error.message : "Vectora Bot: Engine setup failed");
    process.exitCode = 1;
  }
}
