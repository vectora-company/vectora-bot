// Usage de tokens reportado pela Engine (ChatCompletion.usage / eventos).
export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
}

function numberField(record: Record<string, unknown>, names: string[]): number | undefined {
  for (const name of names) {
    const value = record[name];
    if (typeof value === "number" && Number.isFinite(value) && value >= 0) return Math.floor(value);
  }
  return undefined;
}

/** Normaliza os formatos OpenAI-compatível e nativo; null sem usage válido. */
export function parseTokenUsage(value: unknown): TokenUsage | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  const input = numberField(record, ["input_tokens", "prompt_tokens", "inputTokens", "promptTokens"]);
  const output = numberField(record,
    ["output_tokens", "completion_tokens", "outputTokens", "completionTokens"]);
  const total = numberField(record, ["total_tokens", "totalTokens"]);
  if (input === undefined && output === undefined && total === undefined) return null;
  const inputTokens = input ?? Math.max(0, (total ?? 0) - (output ?? 0));
  const outputTokens = output ?? Math.max(0, (total ?? 0) - inputTokens);
  return { inputTokens, outputTokens, totalTokens: total ?? inputTokens + outputTokens };
}

/** Usage de uma lista de eventos de stream (evento type=usage) ou completion. */
export function usageFromEvents(events: readonly unknown[]): TokenUsage | null {
  let found: TokenUsage | null = null;
  for (const event of events) {
    if (!event || typeof event !== "object" || Array.isArray(event)) continue;
    const record = event as Record<string, unknown>;
    const candidate = parseTokenUsage(record.usage) ??
      (record.type === "usage" ? parseTokenUsage(record) : null);
    if (candidate) found = candidate;
  }
  return found;
}
