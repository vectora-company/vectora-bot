import { describe, expect, it } from "vitest";
import { githubAppConfig } from "./github-connector-config";

describe("GitHub App configuration", () => {
  it("requires an explicitly configured app", () => {
    expect(githubAppConfig({})).toBeNull();
    expect(githubAppConfig({ VECTORA_GITHUB_CLIENT_ID: "Iv123" })).toBeNull();
  });

  it("accepts the product's own app and rejects invalid values", () => {
    expect(githubAppConfig({ VECTORA_GITHUB_CLIENT_ID: "Iv123", VECTORA_GITHUB_APP_SLUG: "vectora-bot" }))
      .toEqual({ clientId: "Iv123", slug: "vectora-bot" });
    expect(githubAppConfig({ VECTORA_GITHUB_CLIENT_ID: "bad id", VECTORA_GITHUB_APP_SLUG: "vectora-bot" })).toBeNull();
  });
});
