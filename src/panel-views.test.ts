import { describe, expect, it } from "vitest";
import { PANEL_VIEWS } from "./panel-views.js";
import { renderPanel } from "./panel-ui.js";

describe("panel view registry", () => {
  it("registers unique views with a permission and capability", () => {
    expect(new Set(PANEL_VIEWS.map(view => view.id)).size).toBe(PANEL_VIEWS.length);
    for (const view of PANEL_VIEWS) {
      expect(view.permission).toBe("panel-session");
      expect(view.capability).toBeTruthy();
      for (const locale of ["pt", "en", "es"] as const)
        expect(renderPanel(locale)).toContain('data-page="' + view.id + '"');
    }
  });
  it("exposes triage, channels and integrations as primary views, with automations as a workspace tab", () => {
    expect(PANEL_VIEWS.filter(view => view.primary).map(view => view.id))
      .toEqual(["triage", "channelsPage", "integrationsPage"]);
    expect(PANEL_VIEWS.find(view => view.id === "prAutomations")?.surface).toBe("workspace-tab");
  });
});
