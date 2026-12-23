import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ControlPanel } from "../../src/panel.js";
import { SessionStore } from "../../src/session-store.js";

const dir = mkdtempSync(join(tmpdir(), "vectora-browser-"));
const store = new SessionStore(join(dir, "host.sqlite"));
const host = process.env.VECTORA_TEST_PANEL_HOST || "127.0.0.1";
const panel = new ControlPanel({ store, ...(host !== "127.0.0.1" ? { trustedPrivateHost: host } : {}), configPath: join(dir, "config.json"),
  token: "browser-test-token-0123456789" });
await panel.listen(host, Number(process.env.VECTORA_TEST_PANEL_PORT || 18788));
for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, () => {
  void panel.close().then(() => { store.close(); process.exit(0); });
});
