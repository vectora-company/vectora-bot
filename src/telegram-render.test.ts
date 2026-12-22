import { describe, expect, it } from "vitest";
import { TELEGRAM_TEXT_LIMIT, telegramChunks, telegramHtml, telegramPlainText } from "./telegram-render.js";

describe("telegramHtml", () => {
  it("escapa HTML e converte ênfase, código, link, título e lista", () => {
    const html = telegramHtml("# Título\n- **forte** e *leve* e `a<b`\n[site](https://example.com/?a=1&b=2)\n<script>");
    expect(html).toContain("<b>Título</b>");
    expect(html).toContain("• <b>forte</b> e <i>leve</i> e <code>a&lt;b</code>");
    expect(html).toContain('<a href="https://example.com/?a=1&amp;b=2">site</a>');
    expect(html).toContain("&lt;script&gt;");
    expect(html).not.toContain("<script>");
  });

  it("cerca de código vira pre com linguagem e conteúdo escapado", () => {
    expect(telegramHtml("```ts\nconst x = 1 < 2;\n```"))
      .toBe('<pre><code class="language-ts">const x = 1 &lt; 2;</code></pre>');
  });

  it("menções viram inertes no HTML e no texto puro", () => {
    expect(telegramHtml("oi @alguem")).toContain("@\u2060alguem");
    expect(telegramPlainText("oi @alguem")).toBe("oi @\u2060alguem");
  });
});

describe("telegramChunks", () => {
  it("texto curto é um chunk só; vazio também", () => {
    expect(telegramChunks("oi")).toEqual(["oi"]);
    expect(telegramChunks("")).toEqual([""]);
  });

  it("respeita o teto de 4096 mesmo com linha gigante", () => {
    const chunks = telegramChunks("a".repeat(20_000));
    expect(chunks.length).toBeGreaterThan(1);
    for (const chunk of chunks) {
      expect(chunk.length).toBeLessThanOrEqual(TELEGRAM_TEXT_LIMIT);
      expect(telegramHtml(chunk).length).toBeLessThanOrEqual(TELEGRAM_TEXT_LIMIT);
    }
    expect(chunks.join("")).toBe("a".repeat(20_000));
  });

  it("fecha e reabre cerca de código entre chunks", () => {
    const code = Array.from({ length: 400 }, (_, i) => `linha ${i} ${"x".repeat(30)}`).join("\n");
    const chunks = telegramChunks(`\`\`\`\n${code}\n\`\`\``);
    expect(chunks.length).toBeGreaterThan(1);
    for (const chunk of chunks) {
      expect(chunk.length).toBeLessThanOrEqual(TELEGRAM_TEXT_LIMIT);
      expect(chunk.split("```").length % 2).toBe(1); // cercas balanceadas
    }
  });

  it("preserva pares de substituição ao cortar", () => {
    const chunks = telegramChunks("😀".repeat(5_000));
    expect(chunks.join("")).toBe("😀".repeat(5_000));
  });
});
