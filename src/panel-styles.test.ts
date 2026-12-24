import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { PANEL_STYLES } from "./panel-styles.js";

const THEME = readFileSync(new URL("../scripts/vectora-ui.css", import.meta.url), "utf8");

describe("Vectora design contract", () => {
  it("ships the desktop theme file palette, dark and light", () => {
    for (const token of ["--background: #1f1f1f", "--sidebar: #181818",
      "--background: #ffffff", "--sidebar: #f3f3f3",
      "--ring: #d4d4d4", "--ring: #2b2b2b",
      "--user-bubble: #2563eb", "--kanban-tone-scheduled: #8957e5",
      '@font-face', "JetBrainsMono-Regular.woff2"])
      expect(THEME).toContain(token);
    expect(THEME).toContain(':root[data-theme="light"]');
    expect(PANEL_STYLES).toContain("outline:2px solid var(--ring)");
    // Paleta vive só no arquivo do tema, sem duplicar no CSS legado.
    expect(PANEL_STYLES).not.toContain("--background:#");
  });

  it("keeps literal colors inside token declarations", () => {
    const withoutTokens = PANEL_STYLES.replace(/--[\w-]+\s*:[^;{}]+/g, "");
    expect(withoutTokens).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    expect(PANEL_STYLES).toContain("gap:var(--space-stack)");
  });
});
