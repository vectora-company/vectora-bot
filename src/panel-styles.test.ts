import { describe, expect, it } from "vitest";
import { PANEL_STYLES } from "./panel-styles.js";

describe("Vectora design contract", () => {
  it("defines both palettes and neutral primary and focus colors", () => {
    expect(PANEL_STYLES).toContain("--background:#1f1f1f");
    expect(PANEL_STYLES).toContain("--sidebar:#181818");
    expect(PANEL_STYLES).toContain("--background:#ffffff");
    expect(PANEL_STYLES).toContain("--sidebar:#f3f3f3");
    expect(PANEL_STYLES).toContain("--ring:#d4d4d4");
    expect(PANEL_STYLES).toContain("--ring:#2b2b2b");
    expect(PANEL_STYLES).toContain("outline:2px solid var(--ring)");
  });

  it("keeps literal colors inside token declarations", () => {
    const withoutTokens = PANEL_STYLES.replace(/--[\\w-]+\\s*:[^;{}]+/g, "");
    expect(withoutTokens).not.toMatch(/#[0-9a-f]{3,8}\\b/i);
    expect(PANEL_STYLES).toContain("gap:var(--space-stack)");
  });
});
