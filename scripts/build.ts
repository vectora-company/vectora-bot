import { existsSync, realpathSync } from "node:fs";
import { cp, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { engineSetupHint, resolveEngine } from "../src/engine-path.js";

// Minimal typing for the Bun build API used here; the script runs under Bun.
declare const Bun: {
  build(options: {
    entrypoints: string[];
    target: string;
    format: string;
    external: string[];
    minify: boolean;
  }): Promise<{
    success: boolean;
    logs: unknown[];
    outputs: { text(): Promise<string> }[];
  }>;
};

// Produce a standalone Node package with this platform's compiled Engine
// binding bundled in. The normal global install does not need this: its
// postinstall clones and builds the Engine on the operator's machine.
const engine = resolveEngine();
if (!engine || !engine.built) throw new Error(engineSetupHint(engine));
const bindingDir = engine.bindingDir;
const output = resolve(".vectora-build/vectora-bot");
const botPackage = JSON.parse(await readFile("package.json", "utf8")) as {
  name: string; version: string; description: string; license: string;
};
const enginePackage = JSON.parse(
  await readFile(join(bindingDir, "package.json"), "utf8"),
) as { version: string };
const native = join(bindingDir, "native");
const binaries = (await readdir(native)).filter((name) => name.endsWith(".node"));
if (binaries.length !== 1) throw new Error("Build exactly one platform-specific Engine binding before packaging.");
await rm(output, { recursive: true, force: true });
const build = await Bun.build({
  entrypoints: ["src/cli.ts"], target: "node", format: "esm",
  external: [], minify: false,
});
if (!build.success) throw new Error(build.logs.map(String).join("\n"));
await mkdir(join(output, "bin"), { recursive: true });
const code = await build.outputs[0]!.text();
await writeFile(
  join(output, "bin/vectora-bot.js"),
  code.startsWith("#!") ? code : `#!/usr/bin/env node\n${code}`,
  { mode: 0o755 },
);
const bundled = join(output, "node_modules/@vectora/engine");
await mkdir(join(bundled, "native"), { recursive: true });
for (const file of ["package.json", "dist"]) {
  await cp(join(bindingDir, file), join(bundled, file), { recursive: true });
}
for (const file of ["index.js", "index.d.ts", ...binaries]) {
  await cp(join(native, file), join(bundled, "native", file));
}
const license = [join(engine.root, "LICENSE"), join(dirname(dirname(realpathSync(bindingDir))), "LICENSE")]
  .find((path) => existsSync(path));
if (!license) throw new Error("Engine license not found.");
await cp(license, join(bundled, "LICENSE"));
await cp("engine.json", join(output, "engine.json"));
await writeFile(join(output, "package.json"), JSON.stringify({
  name: botPackage.name, version: botPackage.version, type: "module",
  description: botPackage.description, license: botPackage.license,
  bin: { "vectora-bot": "./bin/vectora-bot.js" }, engines: { node: ">=24" },
  os: [process.platform], cpu: [process.arch],
  dependencies: { "@vectora/engine": enginePackage.version },
  bundledDependencies: ["@vectora/engine"],
}, null, 2) + "\n");
await cp("LICENSE", join(output, "LICENSE"));
await cp("docs/integration.md", join(output, "README.md"));
console.log(output);
