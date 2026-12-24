import { copyFileSync } from "node:fs";
copyFileSync(new URL("../src/engine-contract.d.ts", import.meta.url),
  new URL("../dist/engine-contract.d.ts", import.meta.url));

// Paraglide emits ESM JavaScript and declarations outside the TypeScript emitter.
import { cpSync } from "node:fs";
cpSync(new URL("../src/paraglide/", import.meta.url),
  new URL("../dist/paraglide/", import.meta.url), { recursive: true });
