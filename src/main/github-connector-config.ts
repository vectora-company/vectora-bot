export interface GitHubAppConfig {
  clientId: string;
  slug: string;
}

/** The host must configure its own GitHub App before enabling the connector. */
export function githubAppConfig(env: NodeJS.ProcessEnv = process.env): GitHubAppConfig | null {
  const clientId = (env.VECTORA_GITHUB_CLIENT_ID ?? env.OPENBOT_GITHUB_CLIENT_ID)?.trim();
  const slug = (env.VECTORA_GITHUB_APP_SLUG ?? env.OPENBOT_GITHUB_APP_SLUG)?.trim();
  if (!clientId || !slug || !/^[A-Za-z0-9.]+$/u.test(clientId) || !/^[a-z0-9-]+$/u.test(slug)) return null;
  return { clientId, slug };
}
