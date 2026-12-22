import { describe, expect, it } from "vitest";
import { readBotConfig } from "./config.js";

const env = { VECTORA_GITHUB_APP_ID: "123", VECTORA_GITHUB_PRIVATE_KEY_PATH: "/key.pem",
  VECTORA_GITHUB_WEBHOOK_SECRET: "secret-0123456789abcdef", VECTORA_GITHUB_REPOSITORIES: "owner/repo, owner/other",
  VECTORA_GITHUB_INSTALLATIONS: "1, 2", VECTORA_ENGINE_MODEL: "model",
  VECTORA_ENGINE_BASE_URL: "http://localhost:8080/v1" };
describe("Bot configuration", () => {
  it("defaults to self-hosted and parses allowlists", () => {
    const config = readBotConfig(env);
    expect(config.VECTORA_BOT_MODE).toBe("self-hosted");
    expect(config.repositories).toEqual(["owner/repo", "owner/other"]);
    expect(config.installations).toEqual([1, 2]);
  });
  it("rejects unsafe allowlists and hosted mode without identity", () => {
    expect(() => readBotConfig({ ...env, VECTORA_GITHUB_REPOSITORIES: "../repo" })).toThrow();
    expect(() => readBotConfig({ ...env, VECTORA_GITHUB_INSTALLATIONS: "1,0" })).toThrow();
    expect(() => readBotConfig({ ...env, VECTORA_BOT_MODE: "hosted" })).toThrow();
  });
});
