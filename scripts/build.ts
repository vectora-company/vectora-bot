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
// binding bundled in, taken from the sibling Engine checkout (../engine).
// The normal install consumes that sibling checkout directly and never
// clones or builds anything at install time.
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
const bundled = join(output, "node_modules/@vectora-ai/engine");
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
// Baileys é importada dinamicamente em runtime (canal WhatsApp): o bundle
// não a embute, então ela e suas dependências vão copiadas e declaradas.
const baileysDeps: Record<string, string> = {};
{
  const queue = ["@whiskeysockets/baileys"];
  const seen = new Set<string>();
  while (queue.length) {
    const name = queue.shift()!;
    if (seen.has(name)) continue;
    seen.add(name);
    const source = join("node_modules", ...name.split("/"));
    const manifest = JSON.parse(await readFile(join(source, "package.json"), "utf8")) as {
      version: string; dependencies?: Record<string, string>;
    };
    const destination = join(output, "node_modules", ...name.split("/"));
    await mkdir(dirname(destination), { recursive: true });
    await cp(source, destination, { recursive: true, dereference: true });
    baileysDeps[name] = manifest.version;
    for (const dependency of Object.keys(manifest.dependencies ?? {})) queue.push(dependency);
  }
}
await writeFile(join(output, "package.json"), JSON.stringify({
  name: botPackage.name, version: botPackage.version, type: "module",
  description: botPackage.description, license: botPackage.license,
  bin: { "vectora-bot": "./bin/vectora-bot.js" }, engines: { node: ">=24" },
  os: [process.platform], cpu: [process.arch],
  dependencies: { "@vectora-ai/engine": enginePackage.version, ...baileysDeps },
  bundledDependencies: ["@vectora-ai/engine", ...Object.keys(baileysDeps)],
}, null, 2) + "\n");
await cp("LICENSE", join(output, "LICENSE"));
await cp("NOTICE", join(output, "NOTICE"));
await cp("assets", join(output, "assets"), { recursive: true });
await cp("docs/integration.md", join(output, "README.md"));
console.log(output);
