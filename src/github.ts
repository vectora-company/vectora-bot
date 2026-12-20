// GitHub operations use an installation-scoped client supplied by the host.
import { z } from "zod";
import type { ReviewInput, ReviewResult, ReviewTarget } from "./review.js";

export interface InstallationClient {
  /** Only GitHub API paths supplied by this module are passed here. */
  request(path: string, init?: RequestInit): Promise<Response>;
  /** GitHub user ID of the installation's bot, used to verify comment ownership. */
  botUserId: number;
}

export type InstallationResolver = (
  installationId: number,
  repository: string,
) => Promise<InstallationClient | null>;

const pullSchema = z.object({
  number: z.number().int().positive(),
  title: z.string(),
  head: z.object({ sha: z.string().regex(/^[a-f0-9]{40}$/) }),
});
const commentSchema = z.object({
  id: z.number().int().positive(),
  body: z.string().nullable(),
  user: z.object({ id: z.number().int().positive() }).nullable(),
});

function repositoryPath(repository: string): string {
  return `/repos/${repository.split("/").map(encodeURIComponent).join("/")}`;
}

async function boundedText(response: Response, limit: number): Promise<string> {
  if (!response.ok || !response.body) throw new Error("GitHub request failed");
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      size += part.value.byteLength;
      if (size > limit) {
        await reader.cancel();
        throw new Error("GitHub response too large");
      }
      chunks.push(part.value);
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks).toString("utf8");
}

export class GitHubReviews {
  constructor(private readonly resolve: InstallationResolver) {}

  async target(input: ReviewInput): Promise<ReviewTarget | null> {
    const client = await this.resolve(input.installationId, input.repository);
    if (!client) return null;
    const path = `${repositoryPath(input.repository)}/pulls/${input.pullRequest}`;
    const response = await client.request(path);
    if (response.status === 403 || response.status === 404) return null;
    const pull = pullSchema.parse(JSON.parse(await boundedText(response, 64 * 1024)));
    if (pull.number !== input.pullRequest) return null;
    // Do not fetch or run a review for a stale commit.
    const diff = pull.head.sha === input.headSha
      ? await boundedText(await client.request(path, {
          headers: { Accept: "application/vnd.github.diff" },
        }), 1024 * 1024)
      : "";
    return {
      repository: input.repository,
      pullRequest: pull.number,
      headSha: pull.head.sha,
      title: pull.title,
      diff,
    };
  }

  /** Reuse the bot's marked comment after a failed or interrupted publish. */
  async publish(input: ReviewInput, result: ReviewResult, key: string): Promise<{ url: string }> {
    if (!/^[a-f0-9]{64}$/.test(key) || result.summary.length > 60_000) {
      throw new Error("Invalid review result");
    }
    const client = await this.resolve(input.installationId, input.repository);
    if (!client) throw new Error("GitHub access revoked");
    const root = repositoryPath(input.repository);
    const current = pullSchema.parse(JSON.parse(await boundedText(
      await client.request(`${root}/pulls/${input.pullRequest}`), 64 * 1024,
    )));
    if (current.head.sha !== input.headSha) throw new Error("Pull request changed");
    const marker = `<!-- vectora-bot:${key} -->`;
    const body = `${result.summary}\n\n${marker}`;
    const comments = `${root}/issues/${input.pullRequest}/comments`;
    let existing: number | undefined;
    for (let page = 1; page <= 10; page++) {
      const rows = z.array(commentSchema).parse(JSON.parse(await boundedText(
        await client.request(`${comments}?per_page=100&page=${page}`), 1024 * 1024,
      )));
      const match = rows.find((comment) =>
        comment.user?.id === client.botUserId && comment.body?.includes(marker));
      if (match) {
        existing = match.id;
        break;
      }
      if (rows.length < 100) break;
      if (page === 10) throw new Error("Comment lookup limit reached");
    }
    const response = await client.request(
      existing === undefined ? comments : `${root}/issues/comments/${existing}`,
      {
        method: existing === undefined ? "POST" : "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ body }),
      },
    );
    const receipt = z.object({ html_url: z.url() }).parse(JSON.parse(await boundedText(response, 64 * 1024)));
    return { url: receipt.html_url };
  }
}
