// Renderização Markdown -> HTML do Telegram adaptada de
// src/backend/messaging/telegram/telegram-render.ts do OpenBot
// (Synthetify Labs), com o chunking de
// src/backend/messaging/messaging-chunks.ts incorporado (antes vinha via
// slackChunks). Ver NOTICE para proveniência e avisos.

/** Limite de texto do Telegram é 4096; o chunk de Markdown fica abaixo
 * para a expansão em HTML caber, com fallback para texto puro no envio. */
export const TELEGRAM_TEXT_LIMIT = 4096;
const TELEGRAM_CHUNK_CHARACTERS = 3_800;
const FENCE = "```";

export function telegramChunks(markdown: string): string[] {
  return chunkMarkdown(markdown, TELEGRAM_CHUNK_CHARACTERS);
}

export function telegramPlainText(markdown: string): string {
  return inertMentions(markdown);
}

export function telegramHtml(markdown: string): string {
  const out: string[] = [];
  let fence: string[] | null = null;
  let language = "";
  let quote: string[] = [];
  const flushQuote = () => {
    if (quote.length) out.push(`<blockquote>${quote.join("\n")}</blockquote>`);
    quote = [];
  };
  for (const line of markdown.split("\n")) {
    if (line.trimStart().startsWith(FENCE)) {
      if (fence) {
        out.push(preHtml(fence, language));
        fence = null;
      } else {
        flushQuote();
        fence = [];
        language = codeLanguage(line);
      }
      continue;
    }
    if (fence) {
      fence.push(escapeHtml(line));
      continue;
    }
    const quoted = /^>\s?(.*)$/u.exec(line);
    if (quoted) {
      quote.push(inlineHtml(quoted[1] ?? ""));
      continue;
    }
    flushQuote();
    out.push(blockHtml(line));
  }
  flushQuote();
  if (fence) out.push(preHtml(fence, language));
  return out.join("\n");
}

export function escapeHtml(text: string): string {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

function codeLanguage(fenceLine: string): string {
  return /^\s*```([\w+#.-]+)\s*$/u.exec(fenceLine)?.[1] ?? "";
}

function preHtml(lines: string[], language: string): string {
  const code = lines.join("\n");
  return language ? `<pre><code class="language-${language}">${code}</code></pre>` : `<pre>${code}</pre>`;
}

function blockHtml(line: string): string {
  const heading = /^#{1,6}\s+(.*)$/u.exec(line);
  if (heading) return `<b>${inlineHtml(heading[1] ?? "")}</b>`;
  const bullet = /^(\s*)[-*+]\s+(.*)$/u.exec(line);
  if (bullet) return `${bullet[1]}• ${inlineHtml(bullet[2] ?? "")}`;
  return inlineHtml(line);
}

function inlineHtml(line: string): string {
  return line
    .split(/(`[^`]+`)/u)
    .map((part) => {
      if (part.length > 2 && part.startsWith("`") && part.endsWith("`"))
        return `<code>${escapeHtml(part.slice(1, -1))}</code>`;
      const links: string[] = [];
      const text = part.replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/gu, (_match, label: string, url: string) => {
        links.push(`<a href="${escapeHtml(url).replaceAll('"', "&quot;")}">${escapeHtml(inertMentions(label))}</a>`);
        return `\uE002${links.length - 1}\uE002`;
      });
      return nestedStyleTags(
        escapeHtml(inertMentions(text))
          .replace(/\*\*(.+?)\*\*|__(.+?)__/gu, (_match, a: string | undefined, b: string | undefined) => `<b>${a ?? b}</b>`)
          .replace(/(?<![\w*])\*(?!\s)(.+?)(?<!\s)\*(?![\w*])/gu, "<i>$1</i>")
          .replace(/(?<![\p{L}\p{N}\p{M}_])_(?!\s)(.+?)(?<!\s)_(?![\p{L}\p{N}\p{M}_])/gu, "<i>$1</i>")
          .replace(/~~(.+?)~~/gu, "<s>$1</s>"),
      ).replace(/\uE002(\d+)\uE002/gu, (_match, index: string) => links[Number(index)] ?? "");
    })
    .join("");
}

const EMPTY_STYLE_TAG = /<([bis])><\/\1>/gu;

function nestedStyleTags(html: string): string {
  const open: string[] = [];
  let nested = html.replace(/<(\/?)([bis])>/gu, (tag, closing: string, name: string) => {
    if (!closing) {
      open.push(name);
      return tag;
    }
    const index = open.lastIndexOf(name);
    if (index === -1) return tag;
    const inner = open.splice(index).slice(1);
    open.push(...inner);
    const closeInner = inner.toReversed().map((innerName) => `</${innerName}>`);
    const reopenInner = inner.map((innerName) => `<${innerName}>`);
    return `${closeInner.join("")}${tag}${reopenInner.join("")}`;
  });
  for (let previous = ""; previous !== nested; ) {
    previous = nested;
    nested = nested.replace(EMPTY_STYLE_TAG, "");
  }
  return nested;
}

function inertMentions(text: string): string {
  // U+2060 após o @ impede o Telegram de transformar em menção real.
  return text.replace(/@(?=[A-Za-z0-9_])/gu, "@\u2060");
}

/** Chunking de Markdown que fecha e reabre cercas de código entre partes. */
export function chunkMarkdown(text: string, limit: number): string[] {
  const reserve = FENCE.length + 1;
  const chunks: string[] = [];
  let current = "";
  let inFence = false;
  const flush = () => {
    if (!current.trim()) return;
    chunks.push(inFence ? `${current}\n${FENCE}` : current);
    current = inFence ? FENCE : "";
  };
  for (const line of text.split("\n")) {
    const pieces = line.length > limit - reserve * 2 ? hardSplit(line, limit - reserve * 2) : [line];
    for (const piece of pieces) {
      const next = current ? `${current}\n${piece}` : piece;
      if (next.length + (inFence ? reserve : 0) > limit) {
        flush();
        current = current ? `${current}\n${piece}` : piece;
      } else current = next;
    }
    if (line.trimStart().startsWith(FENCE)) inFence = !inFence;
  }
  if (current.trim() && current !== FENCE) chunks.push(current);
  return chunks.length ? chunks : [""];
}

function hardSplit(line: string, size: number): string[] {
  const parts: string[] = [];
  for (let index = 0; index < line.length; ) {
    let end = Math.min(index + size, line.length);
    const before = line.charCodeAt(end - 1);
    const after = line.charCodeAt(end);
    if (end - index > 1 && before >= 0xd800 && before <= 0xdbff && after >= 0xdc00 && after <= 0xdfff) end -= 1;
    parts.push(line.slice(index, end));
    index = end;
  }
  return parts;
}
