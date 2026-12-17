import type { OpenAiCompatibleSettings } from "@vectora/engine";
import {
  chatContractVersion,
  chatStream,
  validateInstalledSkills,
} from "@vectora/engine";

export type EngineChatConfiguration = {
  baseUrl: string;
  model: string;
  apiKey?: string;
  /** Trusted, locally installed skills selected for this request. */
  skills?: Record<
    string,
    {
      version: string;
      dependencies: Record<string, string>;
      instructions: string;
    }
  >;
};

/** Stream model text through the local Rust Engine binding. */
export async function* streamEngineChat(
  prompt: string,
  configuration: EngineChatConfiguration,
): AsyncGenerator<string> {
  const settings: OpenAiCompatibleSettings = {
    base_url: configuration.baseUrl,
    ...(configuration.apiKey ? { api_key: configuration.apiKey } : {}),
  };
  const skills = configuration.skills ?? {};
  const candidates = Object.fromEntries(
    Object.entries(skills).map(([name, skill]) => [
      name,
      [skill.version, skill.dependencies] as [string, Record<string, string>],
    ]),
  );
  const ordered = validateInstalledSkills(candidates);
  const request = {
    contract_version: chatContractVersion(),
    model: configuration.model,
    messages: [
      ...ordered.map((name) => ({
        role: "system",
        content: skills[name]!.instructions,
      })),
      { role: "user", content: prompt },
    ],
  };

  for await (const event of chatStream(settings, request)) {
    if (event.type === "text_delta" && typeof event.text === "string") {
      yield event.text;
    }
  }
}
