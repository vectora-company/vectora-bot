import { createHash } from "node:crypto";
import { migrateBotConfig, updateBotConfig, type BotConfig } from "./bot-config.js";

export const configUnits = {
  persona: ["persona"], models: ["provider", "embeddings", "transcription", "decision"],
  channels: ["channels"], repositories: ["repositories", "repositoryOverrides"],
  policy: ["rules", "language", "budgets"], preferences: ["preferences"],
  user: ["user"], memory: ["memory"], storage: ["storage"],
} as const;
export type ConfigUnit = keyof typeof configUnits;
type Slot = { exists: false } | { exists: true; value: unknown };
export interface Change { path: string[]; original: Slot; proposed: Slot }
export interface ConfigPatch { unit: ConfigUnit; revision: string; changes: Change[] }

function canonical(value: unknown): string {
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
  if (value && typeof value === "object") return "{" + Object.entries(value)
    .sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => JSON.stringify(k) + ":" + canonical(v)).join(",") + "}";
  return JSON.stringify(value) ?? "undefined";
}
export function revisions(config: BotConfig): Record<ConfigUnit, string> {
  return Object.fromEntries(Object.entries(configUnits).map(([unit, keys]) => [
    unit, createHash("sha256").update(canonical(keys.map(k => config[k]))).digest("hex"),
  ])) as Record<ConfigUnit, string>;
}
export class ConfigConflict extends Error {
  constructor(readonly current: BotConfig, readonly conflicts: string[][]) { super("Conflito de configuração"); }
}
function slotAt(root: Record<string, unknown>, path: string[]): Slot {
  let value: unknown = root;
  for (const key of path) {
    if (!value || typeof value !== "object" || !Object.hasOwn(value, key)) return { exists: false };
    value = (value as Record<string, unknown>)[key];
  }
  return { exists: true, value };
}
/** Every runtime writer uses this transaction. Arrays are atomic values. */
export function applyConfigPatch(path: string, patch: ConfigPatch): BotConfig {
  if (!patch || !Object.hasOwn(configUnits, patch.unit) || !/^[a-f0-9]{64}$/.test(patch.revision)
    || !Array.isArray(patch.changes) || patch.changes.length > 2000) throw new Error("Alteração inválida");
  const allowed = configUnits[patch.unit] as readonly string[];
  const validSlot = (s: Slot) => s && (s.exists === false ||
    (s.exists === true && Object.hasOwn(s, "value")));
  const seen: string[] = [];
  for (const change of patch.changes) {
    if (!change || !Array.isArray(change.path) || !change.path.length ||
      !allowed.includes(change.path[0]!) || change.path.some(k =>
        typeof k !== "string" || !k || ["__proto__", "prototype", "constructor"].includes(k)) ||
      !validSlot(change.original) || !validSlot(change.proposed)) throw new Error("Campo inválido");
    const key = JSON.stringify(change.path);
    if (seen.some(s => s === key || s.startsWith(key.slice(0,-1)+",") || key.startsWith(s.slice(0,-1)+",")))
      throw new Error("Campos sobrepostos");
    seen.push(key);
  }
  return updateBotConfig(path, (current) => {
    const next = structuredClone(current) as unknown as Record<string, unknown>;
    const conflicts = patch.changes.filter(change => {
      const remote = slotAt(next, change.path);
      return canonical(remote) !== canonical(change.original) && canonical(remote) !== canonical(change.proposed);
    }).map(change => change.path);
    if (conflicts.length) throw new ConfigConflict(current, conflicts);
    for (const change of patch.changes) {
      let parent = next;
      for (const key of change.path.slice(0, -1)) {
        if (!parent[key] || typeof parent[key] !== "object" || Array.isArray(parent[key]))
          throw new Error("Caminho inválido");
        parent = parent[key] as Record<string, unknown>;
      }
      const key = change.path.at(-1)!;
      if (change.proposed.exists) parent[key] = change.proposed.value;
      else delete parent[key];
    }
    const validated = migrateBotConfig(next);
    return validated;
  });
}
