import { z } from "zod";
import { assertProviderUrl, assertStrongToken, DEFAULT_BOT_CONFIG_PATH, resolveEnvSecrets } from "./operator-config.js";

const requiredString = z.string().trim().min(1);
const url = requiredString.refine((value) => {
  try {
    const parsed = new URL(value);
    return ["http:", "https:"].includes(parsed.protocol) && !parsed.username && !parsed.password;
  } catch { return false; }
});
const envSchema = z.object({
  VECTORA_BOT_MODE: z.enum(["self-hosted", "hosted"]).default("self-hosted"),
  VECTORA_GITHUB_APP_ID: requiredString.regex(/^\d+$/),
  VECTORA_GITHUB_PRIVATE_KEY_PATH: requiredString,
  VECTORA_GITHUB_WEBHOOK_SECRET: requiredString,
  VECTORA_GITHUB_REPOSITORIES: requiredString,
  VECTORA_GITHUB_INSTALLATIONS: requiredString,
  VECTORA_ENGINE_MODEL: requiredString,
  VECTORA_ENGINE_BASE_URL: url,
  VECTORA_WEBHOOK_PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  VECTORA_WEBHOOK_HOST: requiredString.default("127.0.0.1"),
  VECTORA_BOT_DB_PATH: requiredString.default("./data/vectora-bot.sqlite"),
  VECTORA_BOT_CONFIG_PATH: requiredString.default(DEFAULT_BOT_CONFIG_PATH),
  VECTORA_ENGINE_API_KEY: requiredString.optional(),
  VECTORA_REVIEW_TOKEN: requiredString.optional(),
  VECTORA_SERVICES_URL: url.optional(),
  VECTORA_GITHUB_BOT_LOGIN: z.string().trim().regex(/^[a-zA-Z0-9-]+(\[bot\])?$/).optional(),
  VECTORA_GITHUB_ALLOWED_ASSOCIATIONS: z.string().trim().min(1)
    .default("OWNER,MEMBER,COLLABORATOR"),
  VECTORA_GITHUB_ALLOW_FORKS: z.enum(["true", "false"]).default("false"),
  VECTORA_GITHUB_MAX_REVIEWS_PER_DAY: z.coerce.number().int().min(0).max(100_000).default(100),
  VECTORA_HOSTED_ACCOUNT_TOKEN: requiredString.optional(),
});

/** Shared configuration contract for the server and operator commands. */
export function readBotConfig(rawEnv: NodeJS.ProcessEnv) {
  const env = resolveEnvSecrets(rawEnv);
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) throw new Error(`Invalid configuration: ${parsed.error.issues.map((i) => i.path.join(".")).join(", ")}`);
  const config = parsed.data;
  const repositories = config.VECTORA_GITHUB_REPOSITORIES.split(",").map((value) => value.trim());
  const installations = config.VECTORA_GITHUB_INSTALLATIONS.split(",").map((value) => Number(value.trim()));
  if (repositories.some((repo) => !/^[a-zA-Z0-9][a-zA-Z0-9-]{0,38}\/[a-zA-Z0-9_.-]{1,100}$/.test(repo)
      || [".", ".."].includes(repo.split("/")[1] ?? ""))
    || installations.some((id) => !Number.isSafeInteger(id) || id <= 0)) {
    throw new Error("Invalid GitHub repository or installation allowlist");
  }
  if (config.VECTORA_BOT_MODE === "hosted" && (!config.VECTORA_SERVICES_URL || !config.VECTORA_HOSTED_ACCOUNT_TOKEN)) {
    throw new Error("Hosted mode requires Services URL and account token");
  }
  assertStrongToken("VECTORA_GITHUB_WEBHOOK_SECRET", config.VECTORA_GITHUB_WEBHOOK_SECRET);
  assertStrongToken("VECTORA_REVIEW_TOKEN", config.VECTORA_REVIEW_TOKEN);
  assertProviderUrl("VECTORA_ENGINE_BASE_URL", config.VECTORA_ENGINE_BASE_URL, env);
  const allowedAssociations = config.VECTORA_GITHUB_ALLOWED_ASSOCIATIONS.split(",")
    .map((value) => value.trim().toUpperCase()).filter(Boolean);
  if (!allowedAssociations.length ||
      allowedAssociations.some((value) => !/^[A-Z_]+$/.test(value)))
    throw new Error("Invalid VECTORA_GITHUB_ALLOWED_ASSOCIATIONS");
  return { ...config, repositories, installations, allowedAssociations,
    allowForks: config.VECTORA_GITHUB_ALLOW_FORKS === "true" };
}
