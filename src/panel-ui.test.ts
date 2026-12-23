import { Script } from "node:vm";
import { describe, expect, it } from "vitest";
import { PANEL_HTML } from "./panel-ui.js";

describe("panel interface", () => {
  it("provides navigation to every settings view without a banner or token fields", () => {
    for (const page of ["overview", "persona", "provider", "channelsPage", "repositoriesPage", "policy"]) {
      expect(PANEL_HTML).toContain(`data-page="${page}"`);
      expect(PANEL_HTML).toContain(`data-view="${page}"`);
    }
    expect(PANEL_HTML).toContain("<aside");
    expect(PANEL_HTML).not.toContain("banner.svg");
    expect(PANEL_HTML).not.toContain('type="password"');
  });

  it("ships valid browser JavaScript", () => {
    const script = PANEL_HTML.match(/<script>([\s\S]*?)<\/script>/)?.[1];
    expect(script).toBeTruthy();
    expect(() => new Script(script!)).not.toThrow();
  });
});
