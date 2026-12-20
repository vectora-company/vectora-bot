import { cp, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";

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

// Produce a standalone Node package with the platform's compiled Engine binding.
const require = createRequire(import.meta.url);
const engineRoot = resolve(dirname(require.resolve("@vectora/engine")), "..");
const output = resolve(".vectora-build/vectora-bot");
const enginePackage = JSON.parse(await readFile(join(engineRoot, "package.json"), "utf8")) as { version: string };
const native = join(engineRoot, "native");
const binaries = (await readdir(native)).filter((name) => name.endsWith(".node"));
if (binaries.length !== 1) throw new Error("Build exactly one platform-specific Engine binding before packaging.");
await rm(output, { recursive: true, force: true });
const build = await Bun.build({
  entrypoints: ["src/cli.ts"], target: "node", format: "esm",
  external: ["@vectora/engine"], minify: false,
});
if (!build.success) throw new Error(build.logs.map(String).join("\n"));
await mkdir(join(output, "bin"), { recursive: true });
const code = await build.outputs[0]!.text();
await writeFile(join(output, "bin/vectora-bot.js"), `#!/usr/bin/env node\n${code}`, { mode: 0o755 });
const bundled = join(output, "node_modules/@vectora/engine");
await mkdir(join(bundled, "native"), { recursive: true });
for (const file of ["package.json", "dist"]) await cp(join(engineRoot, file), join(bundled, file), { recursive: true });
for (const file of ["index.js", "index.d.ts", ...binaries]) await cp(join(native, file), join(bundled, "native", file));
await cp(resolve("../engine/LICENSE"), join(bundled, "LICENSE"));
await writeFile(join(output, "package.json"), JSON.stringify({
  name: "@vectora/bot", version: "0.1.0", type: "module",
  description: "Vectora Bot standalone review server", license: "AGPL-3.0-only",
  bin: { "vectora-bot": "./bin/vectora-bot.js" }, engines: { node: ">=24" },
  os: [process.platform], cpu: [process.arch],
  dependencies: { "@vectora/engine": enginePackage.version }, bundledDependencies: ["@vectora/engine"],
}, null, 2) + "\n");
await cp("LICENSE", join(output, "LICENSE"));
await cp("docs/integration.md", join(output, "README.md"));
console.log(output);
