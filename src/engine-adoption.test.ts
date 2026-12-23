import { describe, expect, it, vi } from "vitest";
import { migrateBotConfig, resolveProviderProfiles } from "./bot-config.js";
import { chatErrorCode, chatErrorMessage, isRetryableChatError, withChatRetry } from "./engine-errors.js";
import { engineSnapshot, validateHostVersions, type HostEngine } from "./engine-loader.js";
import { SessionStore } from "./session-store.js";
import { executeHostTool, hostToolName, hostTools, providerToolName } from "./tools.js";
import { parseTokenUsage, usageFromEvents } from "./usage.js";

describe("erros e usage da Engine", () => {
  it("classifica EngineChatError por código com retry só no transitório", async () => {
    const rate = Object.assign(new Error("slow down"), { code: "rate_limited" });
    expect(chatErrorCode(rate)).toBe("rate_limited");
    expect(isRetryableChatError(rate)).toBe(true);
    expect(chatErrorMessage(rate)).toMatch(/rate limit/);
    const auth = Object.assign(new Error("nope"), { code: "authentication" });
    expect(isRetryableChatError(auth)).toBe(false);
    expect(chatErrorMessage(auth)).toMatch(/autenticação/);
    expect(chatErrorMessage(Object.assign(new Error("x"), { code: "quota" }))).toMatch(/cota/);
    expect(chatErrorMessage(Object.assign(new Error("x"), { code: "timeout" }))).toMatch(/timeout/);
    expect(chatErrorMessage(Object.assign(new Error("x"), { code: "cancelled" }))).toMatch(/cancelado/);
    let attempts = 0;
    await expect(withChatRetry(async () => {
      attempts++;
      if (attempts < 3) throw rate;
      return "ok";
    }, { delayMs: 1 })).resolves.toBe("ok");
    await expect(withChatRetry(async () => { throw auth; }, { delayMs: 1 })).rejects.toBe(auth);
  });
  it("normaliza usage OpenAI e nativo", () => {
    expect(parseTokenUsage({ prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 }))
      .toEqual({ inputTokens: 10, outputTokens: 5, totalTokens: 15 });
    expect(parseTokenUsage({ input_tokens: 3, output_tokens: 2 }))
      .toEqual({ inputTokens: 3, outputTokens: 2, totalTokens: 5 });
    expect(parseTokenUsage(null)).toBeNull();
    expect(usageFromEvents([{ type: "usage", usage: { input_tokens: 1, output_tokens: 1 } }]))
      .toEqual({ inputTokens: 1, outputTokens: 1, totalTokens: 2 });
  });
});

describe("snapshot de contratos", () => {
  const snapshot = {
    contract_version: 2, chat: 1, embeddings: 1, reranking: 1, runs: 1, verification: 1,
    tools: 1, tool_dispatch: 1, tool_policy: 1, model_tool_loop: 3, tool_result: 2,
  };
  it("valida pelo snapshot quando o binding oferece", () => {
    const binding = { engineContractSnapshot: () => snapshot } as Partial<HostEngine>;
    expect(engineSnapshot(binding as never)).toEqual(snapshot);
    expect(() => validateHostVersions(binding)).not.toThrow();
    expect(() => validateHostVersions({
      engineContractSnapshot: () => ({ ...snapshot, tool_result: 99 }),
    } as Partial<HostEngine>)).toThrow(/toolResult/);
  });
});

describe("perfis de provider na config versionada", () => {
  it("migra v2, ordena fallback e resolve chave do ambiente", () => {
    const migrated = migrateBotConfig({ version: 2, language: "pt-BR" });
    expect(migrated.version).toBe(4);
    expect(migrated.provider.profiles).toEqual([]);
    const config = migrateBotConfig({
      version: 3,
      provider: {
        profiles: [
          { name: "local", protocol: "open_ai_compatible", baseUrl: "http://localhost:11434/v1", model: "llama" },
          { name: "claude", protocol: "native", provider: "anthropic", model: "claude-x" },
        ],
        fallback: ["claude", "local"],
      },
      embeddings: { model: "embed-1", baseUrl: "http://localhost:11434/v1" },
      transcription: { model: "whisper-1" },
      budgets: { tokensPerDay: 100_000 },
    });
    const profiles = resolveProviderProfiles(config, {
      VECTORA_PROFILE_CLAUDE_API_KEY: "sk-test", VECTORA_ENGINE_API_KEY: "sk-geral",
    });
    expect(profiles.map((profile) => profile.name)).toEqual(["claude", "local"]);
    expect(profiles[0]?.apiKey).toBe("sk-test");
    expect(profiles[1]?.apiKey).toBe("sk-geral");
    expect(JSON.stringify(config)).not.toContain("sk-");
    expect(() => migrateBotConfig({
      version: 3, provider: { profiles: [], fallback: ["fantasma"] },
    })).toThrow(/fallback/);
    expect(() => migrateBotConfig({
      version: 3,
      provider: { profiles: [{ name: "x", protocol: "native", model: "m" }], fallback: [] },
    })).toThrow();
  });
});

describe("notas deixam de ser write-only", () => {
  it("lista e busca local/semântica com escopo do usuário", async () => {
    const store = new SessionStore(":memory:");
    try {
      const identity = { operator: "op", channel: "telegram", user: "alice", thread: "1:dm" };
      const session = JSON.stringify(["op", "telegram", "alice", "1:dm"]);
      const claim = store.claimMessage({ ...identity, id: "m1", text: "oi" });
      const save = (id: string, text: string) => executeHostTool(
        store, session, claim.lease!, "turn", {
          id, name: "note.save", arguments: { state: "object", value: { text } },
        }, { identity, idempotencyKey: `key-${id}` });
      await save("c1", "comprar ração para os gatos");
      await save("c2", "reunião com a contabilidade na sexta");
      const list = await executeHostTool(store, session, claim.lease!, "turn", {
        id: "c3", name: "note.list", arguments: { state: "object", value: {} },
      }, { identity });
      expect(list).toContain("ração");
      const local = await executeHostTool(store, session, claim.lease!, "turn", {
        id: "c4", name: "note.search", arguments: { state: "object", value: { query: "gatos ração" } },
      }, { identity });
      expect(local).toContain("busca local");
      expect(local).toContain("ração");
      // Embeddings da Engine: vetor da consulta perto da nota dos gatos.
      const embed = vi.fn(async (_settings: unknown, request: { input_type: string; texts: string[] }) => ({
        contract_version: 1, dimensions: 2, model_switches: [],
        embeddings: request.texts.map((text) =>
          text.includes("gatos") || text.includes("animais") ? [1, 0] : [0, 1]),
      }));
      const semantic = await executeHostTool(store, session, claim.lease!, "turn", {
        id: "c5", name: "note.search", arguments: { state: "object", value: { query: "animais" } },
      }, { identity, engine: { embed: embed as never, embeddingContractVersion: () => 1 },
        embeddings: { protocol: "open_ai_compatible", model: "embed-1" } });
      expect(semantic).toContain("busca semântica");
      expect(semantic.indexOf("ração")).toBeLessThan(semantic.indexOf("contabilidade"));
      // Outro usuário não vê as notas.
      const other = await executeHostTool(store, session, claim.lease!, "turn", {
        id: "c6", name: "note.list", arguments: { state: "object", value: {} },
      }, { identity: { ...identity, user: "bob" } });
      expect(other).toContain("Nenhuma nota");
    } finally { store.close(); }
  });
  it("mapeamento de nomes generalizado sem tabela hardcoded", () => {
    const known = hostTools(1).map((tool) => tool.name);
    expect(known).toContain("note.search");
    expect(providerToolName("note.search")).toBe("note_search");
    expect(hostToolName("note_search", known)).toBe("note.search");
    expect(hostToolName("desconhecida_x", known)).toBe("desconhecida_x");
    expect(providerToolName("a.b.c")).toBe("a_b_c");
  });
});
