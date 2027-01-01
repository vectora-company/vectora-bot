import { Script } from "node:vm";
import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { PANEL_HTML, panelLocale, renderPanel } from "./panel-ui.js";

describe("panel interface", () => {
  it("renders literal Unicode correctly in Bun", () => {
    const html = execFileSync("bun", ["-e",
      'import {renderPanel} from "./src/panel-ui.ts"; process.stdout.write(renderPanel("pt"))',
    ], { encoding: "utf8" });
    for (const text of ["Português", "Español", "<svg", "aria-hidden"]) expect(html).toContain(text);
    expect(html).not.toContain(String.fromCharCode(92) + "u00");
    expect(() => new Script(html.match(/<script>([\s\S]*?)<\/script>/)![1]!)).not.toThrow();
  });
  it("provides navigation to every settings view without a banner, with account login and integrations", () => {
    for (const page of ["overview", "persona", "provider", "repositoriesPage", "accountPage", "integrationsPage", "policy"]) {
      expect(PANEL_HTML).toContain(`data-page="${page}"`);
      expect(PANEL_HTML).toContain(`data-view="${page}"`);
    }
    expect(PANEL_HTML).toContain("<aside");
    expect(PANEL_HTML).not.toContain("banner.svg");
    expect(PANEL_HTML).toContain('id="accountPassword"');
    expect(PANEL_HTML).toContain('id="integrationList"');
  });

  it("ships valid browser JavaScript", () => {
    const script = PANEL_HTML.match(/<script>([\s\S]*?)<\/script>/)?.[1];
    expect(script).toBeTruthy();
    expect(() => new Script(script!)).not.toThrow();
  });

  it("includes the instance menu and light/dark theme choices", () => {
    expect(PANEL_HTML).toContain('aria-controls="instanceMenu"');
    for (const theme of ["light", "dark"]) {
      expect(PANEL_HTML).toContain(`data-theme-choice="${theme}"`);
    }
    expect(PANEL_HTML).toContain('id="signOut"');
  });

  it("edits per-repository language and rules above the global settings", () => {
    expect(PANEL_HTML).toContain('id="repoOverrides"');
    expect(PANEL_HTML).toContain("renderOverrides");
    expect(PANEL_HTML).toContain("unitChanges");
    expect(PANEL_HTML).toContain("repositoryOverrides");
    expect(renderPanel("en")).toContain("Per-repository settings");
    expect(renderPanel("es")).toContain("Configuración por repositorio");
  });

  it("renders each locale with real Unicode and a valid browser script", () => {
    for (const [locale, title] of [["pt", "Visão"], ["en", "Overview"], ["es", "Visión"]] as const) {
      const html = renderPanel(locale);
      expect(html).toContain(`<html lang="${locale}">`);
      expect(html).toContain(title);
      expect(html).not.toContain(String.fromCharCode(92) + "u00");
      const script = html.match(/<script>([\s\S]*?)<\/script>/)?.[1];
      expect(() => new Script(script!)).not.toThrow();
    }
    expect(panelLocale("pt-BR")).toBe("pt");
    expect(panelLocale("unknown")).toBe("pt");
  });
});

// settings estilo Vectora: seções presentes na página
import { PANEL_HTML as HTML_SETTINGS } from "./panel-ui.js";
describe("settings sections", () => {
  it("has the layout categories without a memories section", () => {
    for (const view of ["generalPage","persona","integrationsPage","provider","repositoriesPage","userPage","accountPage","policy"])
      expect(HTML_SETTINGS).toContain(`data-view="${view}"`);
    expect(HTML_SETTINGS).toContain('data-theme-choice="system"');
    for (const label of ["Monitoramento","Visão","Preferências","Geral","Persona","Integrações","IA e Decision Models","Repositórios","Administração","Usuários","Conta Vectora","Ferramentas","Buscar categoria..."])
      expect(HTML_SETTINGS).toContain(label);
    expect(HTML_SETTINGS).not.toContain('data-page="memoriesPage"');
    expect(HTML_SETTINGS).toContain('id="storageStats"');
    expect(HTML_SETTINGS).toContain('id="channels"');
  });
});

describe("IA e Decision Models unificada", () => {
  it("providers first, then IA Models and Decision Models wired to the Engine", () => {
    const order = ["llama.cpp (modelos locais)", "Ollama (modelos locais)",
      "Docker Model Runner (modelos locais)", "Catálogo Hugging Face (modelos locais)",
      "OpenRouter (multi-provider)", "9Router / Omnirouter (proxy local)",
      "IA Models", "Modelo principal do chat", "Decision Models",
      "Permite que o modelo participe destas decisões:"];
    const view = HTML_SETTINGS.slice(HTML_SETTINGS.indexOf('data-view="provider"'));
    const positions = order.map(label => view.indexOf(`>${label}<`));
    expect(positions.every(pos => pos >= 0)).toBe(true);
    expect([...positions].sort((a, b) => a - b)).toEqual(positions);
    expect(HTML_SETTINGS).not.toContain("Indisponível no Bot");
    expect(HTML_SETTINGS).toContain('data-provider-detect="llamacpp"');
    expect(HTML_SETTINGS).toContain('id="decisionEnabled"');
    expect(HTML_SETTINGS).toContain('data-decision-surface="hitl"');
    expect(HTML_SETTINGS).toContain('id="providerBaseUrl"');
    expect(HTML_SETTINGS).toContain('id="profileList"');
  });
});

describe("sidebar e wizard estilo Vectora", () => {
  it("sidebar items are text only, without indentation or group title for integrations", () => {
    const aside = HTML_SETTINGS.slice(HTML_SETTINGS.indexOf("<aside"), HTML_SETTINGS.indexOf("</aside>"));
    const nav = aside.slice(aside.indexOf("<nav"), aside.indexOf("</nav>"));
    expect(nav).not.toContain("<svg");
    expect(nav).not.toContain("pl-6");
    expect(nav).not.toContain("font-semibold");
    for (const label of ["Monitoramento", "Preferências", "Administração"])
      expect(nav).toContain(label);
    // Integrações sem título de grupo: aparece uma vez, como item.
    expect(nav.split(">Integrações<").length - 1).toBe(1);
    expect(aside).toContain("Buscar categoria...");
    expect(aside).toContain("Ctrl K");
    const bottom = HTML_SETTINGS.slice(HTML_SETTINGS.indexOf('class="bottom-nav"'));
    expect(bottom.slice(0, bottom.indexOf("</nav>"))).not.toContain("<svg");
  });
  it("wizard and account have eye toggles and create-account link", () => {
    for (const id of ["wizardPassword", "wizardToken", "accountPassword", "accountToken"])
      expect(HTML_SETTINGS).toContain(`data-eye-toggle="${id}"`);
    expect(HTML_SETTINGS).toContain("https://vectora.company/auth/signup");
    expect(HTML_SETTINGS).toContain("Criar conta Vectora");
    expect(HTML_SETTINGS).not.toContain('id="accountSkip"');
  });
  it("integrations page has summary, search and grouped card containers", () => {
    expect(HTML_SETTINGS).toContain('id="integrationsSummary"');
    expect(HTML_SETTINGS).toContain("integrationGroups");
    expect(HTML_SETTINGS).toContain("group_smart_home");
    expect(HTML_SETTINGS).toContain("w-8 h-8 rounded-md bg-muted");
  });
});
