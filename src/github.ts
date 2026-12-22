// GitHub operations use an installation-scoped client supplied by the host.
import { z } from "zod";
import { normalizeReviewResult, TerminalReviewError, type ReviewFinding, type ReviewInput, type ReviewResult, type ReviewTarget } from "./review.js";

export interface InstallationClient {
  /** Only GitHub API paths supplied by this module are passed here. */
  request(path: string, init?: RequestInit): Promise<Response>;
  /** GitHub user ID of the installation's bot, used to verify comment ownership. */
  botUserId: number;
  botLogin?: string;
}

export type InstallationResolver = (
  installationId: number,
  repository: string,
) => Promise<InstallationClient | null>;

export const LATEST_HEAD_SHA = "0".repeat(40);
const MAX_FILES = 100;
const MAX_FILE_CONTENT = 64 * 1024;
const MAX_CONTEXT = 512 * 1024;

const pullSchema = z.object({
  number: z.number().int().positive(),
  title: z.string().max(1000),
  body: z.string().max(100_000).nullable().optional(),
  draft: z.boolean().optional(),
  state: z.string().max(20).optional(),
  merged: z.boolean().optional(),
  author_association: z.string().max(40).optional(),
  user: z.object({ login: z.string().max(100) }).nullable().optional(),
  base: z.object({ ref: z.string().max(255), sha: z.string().regex(/^[a-f0-9]{40}$/) }).optional(),
  head: z.object({ ref: z.string().max(255).optional(), sha: z.string().regex(/^[a-f0-9]{40}$/),
    repo: z.object({ full_name: z.string().max(200).optional(), fork: z.boolean().optional() })
      .nullable().optional() }),
});
const fileSchema = z.object({
  filename: z.string().min(1).max(1024),
  status: z.string().max(50),
  additions: z.number().int().nonnegative(),
  deletions: z.number().int().nonnegative(),
  patch: z.string().max(256 * 1024).optional(),
});
const checkSchema = z.object({
  name: z.string().max(500),
  status: z.string().max(100),
  conclusion: z.string().max(100).nullable(),
  details_url: z.string().max(2048).nullable().optional(),
});
const reviewSchema = z.object({
  id: z.number().int().positive(),
  body: z.string().nullable().optional(),
  html_url: z.string().url(),
  user: z.object({ id: z.number().int().positive() }).nullable(),
  commit_id: z.string().regex(/^[a-f0-9]{40}$/).nullable().optional(),
});
const contentSchema = z.object({
  type: z.literal("file"),
  encoding: z.literal("base64"),
  size: z.number().int().nonnegative().max(MAX_FILE_CONTENT),
  content: z.string().max(128 * 1024),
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

async function json<T>(response: Response, schema: z.ZodType<T>, limit = 1024 * 1024): Promise<T> {
  return schema.parse(JSON.parse(await boundedText(response, limit)));
}

function safePath(path: string): boolean {
  return path.length <= 1024 && !path.startsWith("/") && !path.includes("\\") &&
    !path.split("/").some((part) => !part || part === "." || part === "..") &&
    !/[\0-\x1f\x7f]/.test(path);
}

function relatedTestCandidates(path: string): string[] {
  const slash = path.lastIndexOf("/");
  const dir = slash >= 0 ? path.slice(0, slash + 1) : "";
  const name = slash >= 0 ? path.slice(slash + 1) : path;
  const dot = name.lastIndexOf(".");
  if (dot <= 0) return [];
  const stem = name.slice(0, dot);
  const ext = name.slice(dot);
  return [
    `${dir}${stem}.test${ext}`,
    `${dir}${stem}.spec${ext}`,
    `${dir}__tests__/${stem}.test${ext}`,
    `tests/${stem}.test${ext}`,
    `test/${stem}.test${ext}`,
  ];
}

/** Lines that GitHub can anchor in the current diff, by path and side. */
export function diffAnchorLines(diff: string): Map<string, { LEFT: Set<number>; RIGHT: Set<number> }> {
  const anchors = new Map<string, { LEFT: Set<number>; RIGHT: Set<number> }>();
  let path: string | null = null;
  let left = 0;
  let right = 0;
  for (const line of diff.split("\n")) {
    if (line.startsWith("+++ b/")) {
      path = line.slice(6).trim();
      if (path === "/dev/null") path = null;
      if (path && !anchors.has(path)) anchors.set(path, { LEFT: new Set(), RIGHT: new Set() });
      continue;
    }
    const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
    if (hunk) {
      left = Number(hunk[1]);
      right = Number(hunk[2]);
      continue;
    }
    if (!path || line.startsWith("diff --git") || line.startsWith("--- ")) continue;
    const entry = anchors.get(path);
    if (!entry) continue;
    if (line.startsWith("+")) entry.RIGHT.add(right++);
    else if (line.startsWith("-")) entry.LEFT.add(left++);
    else if (line.startsWith(" ") || line === "") {
      entry.LEFT.add(left++);
      entry.RIGHT.add(right++);
    }
  }
  return anchors;
}

export function partitionFindings(findings: readonly ReviewFinding[], diff: string): {
  inline: ReviewFinding[];
  unanchored: ReviewFinding[];
} {
  const anchors = diffAnchorLines(diff);
  const inline: ReviewFinding[] = [];
  const unanchored: ReviewFinding[] = [];
  const seen = new Set<string>();
  for (const finding of findings.slice(0, 50)) {
    const side = finding.side ?? "RIGHT";
    const key = `${finding.path}:${side}:${finding.line}:${finding.title}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (safePath(finding.path) && anchors.get(finding.path)?.[side].has(finding.line)) {
      inline.push({ ...finding, side });
    } else unanchored.push(finding);
  }
  return { inline, unanchored };
}

export class GitHubReviews {
  constructor(private readonly resolve: InstallationResolver) {}

  async target(input: ReviewInput): Promise<ReviewTarget | null> {
    const client = await this.resolve(input.installationId, input.repository);
    if (!client) return null;
    const root = repositoryPath(input.repository);
    const path = `${root}/pulls/${input.pullRequest}`;
    const response = await client.request(path);
    if (response.status === 403 || response.status === 404) return null;
    const pull = await json(response, pullSchema, 256 * 1024);
    if (pull.number !== input.pullRequest) return null;
    // PR fechado/merged não é revisado (terminal, sem gastar modelo).
    if ((pull.state && pull.state !== "open") || pull.merged) return null;
    if (input.headSha !== LATEST_HEAD_SHA && pull.head.sha !== input.headSha) {
      return {
        repository: input.repository,
        pullRequest: pull.number,
        headSha: pull.head.sha,
        title: pull.title,
        diff: "",
        trigger: input.trigger,
      };
    }
    const diff = await boundedText(await client.request(path, {
      headers: { Accept: "application/vnd.github.diff" },
    }), 1024 * 1024);

    const files: NonNullable<ReviewTarget["files"]> = [];
    for (let page = 1; page <= 4 && files.length < MAX_FILES; page++) {
      const rows = await json(
        await client.request(`${path}/files?per_page=100&page=${page}`),
        z.array(fileSchema),
        2 * 1024 * 1024,
      );
      for (const row of rows) {
        if (files.length >= MAX_FILES || !safePath(row.filename)) continue;
        files.push({
          path: row.filename,
          status: row.status,
          additions: row.additions,
          deletions: row.deletions,
          ...(row.patch ? { patch: row.patch.slice(0, 64 * 1024) } : {}),
        });
      }
      if (rows.length < 100) break;
    }

    let contextBytes = files.reduce((sum, file) => sum + (file.patch?.length ?? 0), 0);
    const changed = new Set(files.map((file) => file.path));
    const relatedTests = [...new Set(files.flatMap((file) => relatedTestCandidates(file.path)))]
      .filter((candidate) => changed.has(candidate))
      .slice(0, 30);
    // Read-only repository context: changed files and related tests at the
    // exact head SHA. Paths come from GitHub's file list and are revalidated;
    // the model never receives a token or chooses arbitrary paths.
    for (const file of files) {
      if (contextBytes >= MAX_CONTEXT || file.status === "removed") continue;
      if (!relatedTests.includes(file.path) && files.length > 25) continue;
      try {
        const encoded = file.path.split("/").map(encodeURIComponent).join("/");
        const content = await json(
          await client.request(`${root}/contents/${encoded}?ref=${pull.head.sha}`),
          contentSchema,
          192 * 1024,
        );
        const text = Buffer.from(content.content.replace(/\s/g, ""), "base64").toString("utf8");
        if (!text.includes("\0") && contextBytes + text.length <= MAX_CONTEXT) {
          file.content = text;
          contextBytes += text.length;
        }
      } catch {
        // Context is best-effort; the diff remains authoritative.
      }
    }

    let checks: NonNullable<ReviewTarget["checks"]> = [];
    try {
      const result = await json(
        await client.request(`${root}/commits/${pull.head.sha}/check-runs?per_page=100`),
        z.object({ check_runs: z.array(checkSchema).max(100) }),
        512 * 1024,
      );
      checks = result.check_runs.map((check) => ({
        name: check.name,
        status: check.status,
        conclusion: check.conclusion,
        ...(check.details_url ? { detailsUrl: check.details_url } : {}),
      }));
    } catch {
      checks = [];
    }

    return {
      repository: input.repository,
      pullRequest: pull.number,
      headSha: pull.head.sha,
      title: pull.title,
      ...(pull.body ? { body: pull.body.slice(0, 20_000) } : {}),
      ...(pull.base?.ref ? { baseRef: pull.base.ref } : {}),
      ...(pull.head.ref ? { headRef: pull.head.ref } : {}),
      ...(pull.user?.login ? { author: pull.user.login } : {}),
      ...(pull.author_association ? { authorAssociation: pull.author_association } : {}),
      fromFork: Boolean(pull.head.repo?.fork) ||
        Boolean(pull.head.repo?.full_name &&
          pull.head.repo.full_name.toLowerCase() !== input.repository.toLowerCase()),
      draft: Boolean(pull.draft),
      ...(pull.state ? { state: pull.state } : {}),
      diff,
      files,
      checks,
      relatedTests,
      trigger: input.trigger,
    };
  }

  /** Publish one formal review, reconciling a prior partial publish by marker. */
  async publish(input: ReviewInput, result: ReviewResult, key: string): Promise<{ url: string }> {
    if (!/^[a-f0-9]{64}$/.test(key) || result.summary.length > 60_000) {
      throw new Error("Invalid review result");
    }
    const client = await this.resolve(input.installationId, input.repository);
    if (!client) throw new Error("GitHub access revoked");
    const root = repositoryPath(input.repository);
    const pullPath = `${root}/pulls/${input.pullRequest}`;
    const current = await json(await client.request(pullPath), pullSchema, 256 * 1024);
    if ((current.state && current.state !== "open") || current.merged)
      throw new TerminalReviewError("Pull request closed");
    if (current.head.sha !== input.headSha) throw new Error("Pull request changed");
    const marker = `<!-- vectora-bot:${key} -->`;

    for (let page = 1; page <= 10; page++) {
      const reviews = await json(
        await client.request(`${pullPath}/reviews?per_page=100&page=${page}`),
        z.array(reviewSchema),
        2 * 1024 * 1024,
      );
      const existing = reviews.find((review) =>
        review.user?.id === client.botUserId && review.body?.includes(marker));
      if (existing) return { url: existing.html_url };
      if (reviews.length < 100) break;
      if (page === 10) throw new Error("Review lookup limit reached");
    }

    const diff = await boundedText(await client.request(pullPath, {
      headers: { Accept: "application/vnd.github.diff" },
    }), 1024 * 1024);
    const { inline, unanchored } = partitionFindings(result.findings ?? [], diff);
    const extra = unanchored.length
      ? `\n\n### Achados sem âncora válida no diff\n\n${unanchored.map((finding) =>
        `- **${finding.severity}** \`${finding.path}:${finding.line}\` — ${finding.title}: ${finding.body}`).join("\n")}`
      : "";
    // Marcador de reconciliação nunca é truncado: reserva o espaço dele.
    const body = `${`${result.summary}${extra}`.slice(0, 65_000 - marker.length - 2)}\n\n${marker}`;
    const normalized = normalizeReviewResult(result);
    const event = normalized.verdict === "approve"
      ? "APPROVE"
      : normalized.verdict === "request_changes" ? "REQUEST_CHANGES" : "COMMENT";
    const payload = {
      commit_id: input.headSha,
      body,
      event,
      comments: inline.map((finding) => ({
        path: finding.path,
        line: finding.line,
        side: finding.side ?? "RIGHT",
        body: `**${finding.severity}: ${finding.title}**\n\n${finding.body}`,
      })),
    };
    let response = await client.request(`${pullPath}/reviews`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (!response.ok && payload.comments.length) {
      // A line can become invalid between diff fetch and publish. Preserve
      // the review by moving inline findings into the body and retrying once;
      // the marker makes a lost first response reconcilable on the next run.
      const fallbackText = `${result.summary}${extra}\n\n### Achados inline não ancorados\n\n${inline.map((finding) =>
        `- **${finding.severity}** \`${finding.path}:${finding.line}\` — ${finding.title}: ${finding.body}`).join("\n")}`;
      const fallbackBody = `${fallbackText.slice(0, 65_000 - marker.length - 2)}\n\n${marker}`;
      response = await client.request(`${pullPath}/reviews`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ commit_id: input.headSha, body: fallbackBody, event, comments: [] }),
      });
    }
    if (!response.ok) throw new Error("GitHub review publish failed");
    const receipt = await json(response, z.object({ html_url: z.string().url() }), 64 * 1024);
    return { url: receipt.html_url };
  }
}
