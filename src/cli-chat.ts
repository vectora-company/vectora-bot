import type { ToolResult } from "./engine-contract.js";
import { randomUUID } from "node:crypto";
import { userInfo } from "node:os";
import { createInterface } from "node:readline/promises";
import { resolve } from "node:path";
import { z } from "zod";
import type { ChannelAdapter, ChannelApproval, ChannelIdentity } from "./channel.js";
import { loadHostEngine } from "./engine-loader.js";
import { HostRuntime, turnBudgetFromEnv, type HostOptions } from "./host-runtime.js";
import { SessionStore } from "./session-store.js";
import { hostOptionsFromConfig, loadDeclarativeConfig, resolveEnvSecrets } from "./operator-config.js";

const chatConfig = z.object({
  VECTORA_ENGINE_MODEL: z.string().trim().min(1),
  VECTORA_ENGINE_BASE_URL: z.string().url().refine((s) => {
    const u = new URL(s); return ["http:", "https:"].includes(u.protocol) && !u.username && !u.password;
  }),
  VECTORA_ENGINE_API_KEY: z.string().trim().min(1).optional(),
  VECTORA_BOT_DB_PATH: z.string().trim().min(1).default("./data/vectora-bot.sqlite"),
  VECTORA_CHAT_THREAD: z.string().trim().min(1).default("default"),
});

export async function runCliChat(rawEnv: NodeJS.ProcessEnv): Promise<void> {
  const env = resolveEnvSecrets(rawEnv);
  const parsed = chatConfig.safeParse(env);
  if (!parsed.success) throw new Error("Configuração de chat inválida: " +
    parsed.error.issues.map((i) => i.path.join(".")).join(", "));
  const config = parsed.data;
  const options: HostOptions = hostOptionsFromConfig(loadDeclarativeConfig(env), env,
    { operator: "local", baseUrl: config.VECTORA_ENGINE_BASE_URL, model: config.VECTORA_ENGINE_MODEL,
      ...(config.VECTORA_ENGINE_API_KEY ? { apiKey: config.VECTORA_ENGINE_API_KEY } : {}),
      ...turnBudgetFromEnv(env) });
  const { binding } = await loadHostEngine(env);
  const store = new SessionStore(resolve(config.VECTORA_BOT_DB_PATH));
  const terminal = createInterface({ input: process.stdin, output: process.stdout });
  const identity: ChannelIdentity = { channel: "cli", operator: "local", user: userInfo().username,
    thread: config.VECTORA_CHAT_THREAD };
  const approvals: { answer: Omit<ChannelApproval, "approved">; details: unknown }[] = [];
  const channel: ChannelAdapter = {
    async send(_identity, text) { console.log(text); },
    async requestApproval(who, turnId, request, details) {
      if (!approvals.some((a) => a.answer.bindingDigest === request.binding_digest))
        approvals.push({ answer: { ...who, turnId, bindingDigest: request.binding_digest },
          details: { tool: request.tool_name, arguments: details } });
    },
  };
  options.approvalUsers = [identity.user];
  const runtime = new HostRuntime(binding, store, channel,
    { ...options, channelName: "cli" });
  async function resolveApprovals() {
    while (approvals.length) {
      const item = approvals.shift()!;
      const answer = await terminal.question(`Aprovar ${JSON.stringify(item.details)}? [s/N] `);
      await runtime.approve({ ...item.answer, approved: answer.trim().toLowerCase() === "s" });
    }
  }
  try {
    const interrupted = store.recover(identity);
    for (const turn of interrupted) {
      const answer = await terminal.question(`Turno ${turn.id} interrompido. Cancelar sem repetir efeitos? [s/N] `);
      if (answer.trim().toLowerCase() !== "s") throw new Error("Reconcilie o turno antes de continuar");
      const outcomes: ToolResult[] = [];
      for (const pending of turn.checkpoint?.loop.pending_results ?? []) {
        if (pending.result && pending.result.effect_state !== "unknown") continue;
        const effect = pending.effect === "read_only" ? "not_applicable" :
          (await terminal.question(`Efeito de ${pending.tool_name} (${pending.call_id}): aplicado [a] ou não aplicado [n]? `))
            .trim().toLowerCase();
        if (effect !== "not_applicable" && effect !== "a" && effect !== "n")
          throw new Error("Efeito não confirmado");
        const run = turn.checkpoint!.run.identity;
        outcomes.push({ contract_version: binding.toolResultContractVersion(), run_id: run.run_id,
          turn_id: run.turn_id, call_id: pending.call_id, tool_name: pending.tool_name,
          status: "cancelled", effect_state: effect === "a" ? "applied" :
            effect === "n" ? "not_applied" : "not_applicable", parts: [] });
      }
      await runtime.reconcileAndCancel(identity, turn.id, outcomes);
    }
    await runtime.resume(identity);
    await resolveApprovals();
    console.log("Chat local. Digite /sair para encerrar.");
    for (;;) {
      const text = await terminal.question("> ");
      if (text.trim() === "/sair") break;
      if (!text.trim()) continue;
      await runtime.receive({ ...identity, id: randomUUID(), text });
      await resolveApprovals();
    }
  } finally { terminal.close(); store.close(); }
}
