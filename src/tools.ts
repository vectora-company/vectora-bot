import type { ToolContract, JsonValue } from "./engine-contract.js";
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
  ];
}

export function executeHostTool(
  store: SessionStore, session: string, lease: string, turnId: string, call: { id: string; name: string; arguments: unknown },
): string {
  if (call.name === "time.now") return new Date().toISOString();
  if (call.name === "note.save") {
    const args = call.arguments as { state?: string; value?: { text?: unknown } };
    if (args?.state !== "object" || typeof args.value?.text !== "string" ||
      !args.value.text.trim() || args.value.text.length > 4000) throw new Error("Argumentos inválidos");
    store.saveNote(session, lease, JSON.stringify([turnId, call.id]), args.value.text);
    return "Nota salva.";
  }
  throw new Error("Ferramenta desconhecida");
}

/** Provider function names must match the OpenAI-compatible identifier grammar. */
export function providerToolName(name: string): string {
  if (name === "time.now") return "time_now";
  if (name === "note.save") return "note_save";
  return name;
}
export function hostToolName(name: string): string {
  if (name === "time_now") return "time.now";
  if (name === "note_save") return "note.save";
  return name;
}
