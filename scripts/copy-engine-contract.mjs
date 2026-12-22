import { copyFileSync } from "node:fs";
copyFileSync(new URL("../src/engine-contract.d.ts", import.meta.url),
  new URL("../dist/engine-contract.d.ts", import.meta.url));
