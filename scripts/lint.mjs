import { readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
for (const file of readdirSync(new URL(".", import.meta.url))) {
  if (!file.endsWith(".mjs")) continue;
  const result = spawnSync(process.execPath, ["--check", fileURLToPath(new URL(file, import.meta.url))], { stdio: "inherit" });
  if (result.error || result.status !== 0) process.exit(result.status || 1);
}
