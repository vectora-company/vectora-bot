import type { ChannelIdentity } from "./channel.js";
import type { ToolContract, JsonValue } from "./engine-contract.js";
import type { HostEngine } from "./engine-loader.js";
import type { SessionStore } from "./session-store.js";

export function hostTools(version: number): ToolContract[] {
  const object = (properties: Record<string, JsonValue>, required: string[]) =>
    ({ type: "object", properties, required, additionalProperties: false });
  return [
    { contract_version: version, schema_version: "1", name: "time.now",
      description: "Retorna a hora UTC atual.", input_schema: object({}, []),
      required_capability: "time.read", timeout_ms: 1000, effect: "read_only", idempotency: "idempotent" },
    { contract_version: version, schema_version: "1", name: "note.save",
      description: "Salva uma nota privada do operador após aprovação.",
      input_schema: object({ text: { type: "string", minLength: 1, maxLength: 4000 } }, ["text"]),
      required_capability: "note.write", timeout_ms: 1000, effect: "external_effect", idempotency: "requires_key" },
    { contract_version: version, schema_version: "1", name: "note.list",
      description: "Lista as notas privadas recentes do usuário.",
      input_schema: object({ limit: { type: "integer", minimum: 1, maximum: 50 } }, []),
      required_capability: "note.read", timeout_ms: 1000, effect: "read_only", idempotency: "idempotent" },
    { contract_version: version, schema_version: "1", name: "note.search",
      description: "Busca nas notas privadas do usuário por texto ou significado.",
      input_schema: object({ query: { type: "string", minLength: 1, maxLength: 500 } }, ["query"]),
      required_capability: "note.read", timeout_ms: 10_000, effect: "read_only", idempotency: "idempotent" },
  ];
}

export interface ToolContext {
  identity?: ChannelIdentity;
  engine?: Pick<HostEngine, "embed" | "embeddingContractVersion">;
  embeddings?: {
    protocol: "open_ai_compatible" | "open_router" | "cohere" | "voyage" | "ollama";
    baseUrl?: string;
    apiKey?: string;
    model: string;
  };
  idempotencyKey?: string;
}

function argsObject(call: { arguments: unknown }): Record<string, unknown> {
  const args = call.arguments as { state?: string; value?: Record<string, unknown> } | undefined;
  if (args?.state !== "object" || !args.value || typeof args.value !== "object")
    throw new Error("Argumentos inválidos");
  return args.value;
}

function cosine(a: number[], b: number[]): number {
  if (a.length !== b.length || !a.length) return -1;
  let dot = 0, normA = 0, normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i]! * b[i]!;
    normA += a[i]! ** 2;
    normB += b[i]! ** 2;
  }
  return normA && normB ? dot / (Math.sqrt(normA) * Math.sqrt(normB)) : -1;
}

/** Busca local honesta: termos da consulta pontuando as notas. */
export function searchNotesLocal(
  notes: readonly { text: string }[], query: string,
): { text: string; score: number }[] {
  const terms = query.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((term) => term.length > 1);
  return notes.map((note) => {
    const haystack = note.text.toLowerCase();
    const score = terms.reduce((sum, term) => sum + (haystack.includes(term) ? 1 : 0), 0);
    return { text: note.text, score };
  }).filter((hit) => hit.score > 0).sort((a, b) => b.score - a.score);
}

async function searchNotes(
  store: SessionStore, identity: ChannelIdentity, query: string, context: ToolContext,
): Promise<string> {
  const notes = store.listNotes(identity.operator, identity.user, 200);
  if (!notes.length) return "Nenhuma nota salva.";
  const embeddings = context.embeddings;
  if (embeddings && context.engine?.embed) {
    try {
      const settings = {
        protocol: embeddings.protocol,
        settings: {
          ...(embeddings.baseUrl ? { base_url: embeddings.baseUrl } : {}),
          ...(embeddings.apiKey ? { api_key: embeddings.apiKey } : {}),
        },
      };
      const contract = context.engine.embeddingContractVersion?.() ?? 1;
      const missing = notes.filter((note) => !note.embedding);
      if (missing.length) {
        const response = await context.engine.embed(settings, {
          contract_version: contract, model: embeddings.model,
          input_type: "document", texts: missing.map((note) => note.text),
        });
        missing.forEach((note, index) => {
          const vector = response.embeddings[index];
          if (vector) {
            note.embedding = vector;
            store.saveNoteEmbedding(identity.operator, identity.user, note.callId, vector);
          }
        });
      }
      const queryResponse = await context.engine.embed(settings, {
        contract_version: contract, model: embeddings.model,
        input_type: "query", texts: [query],
      });
      const queryVector = queryResponse.embeddings[0];
      if (queryVector) {
        const ranked = notes
          .filter((note) => note.embedding)
          .map((note) => ({ text: note.text, score: cosine(queryVector, note.embedding!) }))
          .sort((a, b) => b.score - a.score)
          .slice(0, 10);
        if (ranked.length)
          return "Notas encontradas (busca semântica via Engine):\n" +
            ranked.map((hit) => `- ${hit.text}`).join("\n");
      }
    } catch { /* cai para a busca local abaixo, declarada como tal */ }
  }
  const hits = searchNotesLocal(notes, query).slice(0, 10);
  return hits.length
    ? `Notas encontradas (busca local por termos):\n${hits.map((hit) => `- ${hit.text}`).join("\n")}`
    : "Nenhuma nota encontrada para essa busca (busca local por termos).";
}

export async function executeHostTool(
  store: SessionStore, session: string, lease: string, turnId: string,
  call: { id: string; name: string; arguments: unknown },
  context: ToolContext = {},
): Promise<string> {
  if (call.name === "time.now") return new Date().toISOString();
  if (call.name === "note.save") {
    const value = argsObject(call);
    if (typeof value.text !== "string" || !value.text.trim() || value.text.length > 4000)
      throw new Error("Argumentos inválidos");
    const key = context.idempotencyKey ?? JSON.stringify([turnId, call.id]);
    store.saveNote(session, lease, key, value.text);
    return "Nota salva.";
  }
  if (call.name === "note.list" || call.name === "note.search") {
    if (!context.identity) throw new Error("Identidade ausente para ler notas");
    const value = argsObject(call);
    if (call.name === "note.list") {
      const limit = typeof value.limit === "number" ? Math.min(Math.max(1, value.limit), 50) : 20;
      const notes = store.listNotes(context.identity.operator, context.identity.user, limit);
      return notes.length
        ? `Notas recentes:\n${notes.map((note) => `- ${note.text}`).join("\n")}`
        : "Nenhuma nota salva.";
    }
    if (typeof value.query !== "string" || !value.query.trim() || value.query.length > 500)
      throw new Error("Argumentos inválidos");
    return searchNotes(store, context.identity, value.query, context);
  }
  throw new Error("Ferramenta desconhecida");
}

/**
 * Nomes de ferramenta para o provider (gramática OpenAI-compatível),
 * generalizado sem tabela hardcoded; a volta só resolve ferramentas
 * registradas, para não inventar nome com ponto.
 */
export function providerToolName(name: string): string {
  return name.replace(/[^a-zA-Z0-9_-]/g, "_");
}
export function hostToolName(name: string, known?: readonly string[]): string {
  if (known) return known.find((candidate) => providerToolName(candidate) === name) ?? name;
  return name;
}
