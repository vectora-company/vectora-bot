import { describe, expect, it } from "vitest";
import { panelServicesUrl } from "./cli-panel.js";

describe("panel Services address", () => {
  it("defaults to the public Services endpoint", () => {
    expect(panelServicesUrl({})).toBe("https://services.vectora.company");
    expect(panelServicesUrl({ VECTORA_SERVICES_URL: "  " })).toBe("https://services.vectora.company");
  });

  it("honors an operator-provided endpoint", () => {
    expect(panelServicesUrl({ VECTORA_SERVICES_URL: " https://services.example " }))
      .toBe("https://services.example");
  });
});
