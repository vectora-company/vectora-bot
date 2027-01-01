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
    expect(() => new Script(html.match(/<script>([\s\S]*?)<\/script>/)![1]!)).not.toThrow();
  });
  it("provides a triage workspace and separate pages for each setting", () => {
    for (const page of ["triage", "prAutomations", "persona", "providersPage", "modelsPage", "decisionModelsPage", "channelsPage", "repositoriesPage", "accountPage", "integrationsPage", "policy"]) {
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
    for (const [locale, title] of [["pt", "Triagem"], ["en", "Triage"], ["es", "Triaje"]] as const) {
      const html = renderPanel(locale);
      expect(html).toContain(`<html lang="${locale}">`);
      expect(html).toContain(title);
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
  it("keeps separate settings destinations and removes the old health overview", () => {
    for (const view of ["generalPage","persona","integrationsPage","providersPage","modelsPage","decisionModelsPage","channelsPage","repositoriesPage","userPage","accountPage","policy"])
      expect(HTML_SETTINGS).toContain(`data-view="${view}"`);
    expect(HTML_SETTINGS).toContain('data-theme-choice="system"');
    for (const label of ["Monitoramento","Triagem","Preferências","Geral","Persona","Integrações","Modelos e provedores","Modelos","Decision Models","Repositórios","Administração","Usuários","Conta Vectora","Ferramentas","Buscar categoria..."])
      expect(HTML_SETTINGS).toContain(label);
    expect(HTML_SETTINGS).not.toContain('data-page="memoriesPage"');
    expect(HTML_SETTINGS).not.toContain('data-view="overview"');
    expect(HTML_SETTINGS).not.toContain('id="healthStatus"');
    expect(HTML_SETTINGS).toContain('id="storageStats"');
    expect(HTML_SETTINGS).toContain('id="channels"');
  });
});

describe("provider, model and decision model pages", () => {
  it("keeps provider routing, chat models and decision models on separate pages", () => {
    const providers = HTML_SETTINGS.slice(HTML_SETTINGS.indexOf('data-view="providersPage"'), HTML_SETTINGS.indexOf('data-view="modelsPage"'));
    const models = HTML_SETTINGS.slice(HTML_SETTINGS.indexOf('data-view="modelsPage"'), HTML_SETTINGS.indexOf('data-view="decisionModelsPage"'));
    const decisions = HTML_SETTINGS.slice(HTML_SETTINGS.indexOf('data-view="decisionModelsPage"'), HTML_SETTINGS.indexOf('data-view="repositoriesPage"'));
    expect(providers).toContain("llama.cpp (modelos locais)");
    expect(providers).toContain('id="profileList"');
    expect(providers).not.toContain('id="providerBaseUrl"');
    expect(models).toContain('id="providerBaseUrl"');
    expect(models).toContain('id="embeddingsUrl"');
    expect(models).not.toContain('id="decisionEnabled"');
    expect(decisions).toContain('id="decisionEnabled"');
    expect(decisions).toContain('data-decision-surface="hitl"');
    expect(HTML_SETTINGS).not.toContain("Indisponível no Bot");
    expect(HTML_SETTINGS).toContain('data-provider-detect="llamacpp"');
  });
});

describe("sidebar e wizard estilo Vectora", () => {
  it("sidebar uses icons and a separately scrolling navigation list", () => {
    const aside = HTML_SETTINGS.slice(HTML_SETTINGS.indexOf("<aside"), HTML_SETTINGS.indexOf("</aside>"));
    const nav = aside.slice(aside.indexOf("<nav"), aside.indexOf("</nav>"));
    expect(nav).toContain("<svg");
    expect(nav).not.toContain("pl-6");
    expect(nav).not.toContain("font-semibold");
    for (const label of ["Monitoramento", "Preferências", "Administração"])
      expect(nav).toContain(label);
    // Integrações sem título de grupo: aparece uma vez, como item.
    expect(nav.split(">Integrações<").length - 1).toBe(1);
    expect(aside).toContain("Buscar categoria...");
    expect(aside).toContain("Ctrl K");
    expect(nav).toContain("overflow-y-auto");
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

describe("rodapé com usuário logado e login social", () => {
  it("footer and menu heading are the logged user, not Vectora Bot/Local", () => {
    const sidefoot = HTML_SETTINGS.slice(HTML_SETTINGS.indexOf('class="sidefoot"'),
      HTML_SETTINGS.indexOf("</aside>"));
    expect(sidefoot).not.toContain(">Vectora Bot<");
    expect(sidefoot).not.toContain("VB");
    expect(sidefoot).not.toContain(">Local");
    expect(sidefoot.match(/data-account-name/g)?.length).toBe(2);
    expect(sidefoot).not.toContain("data-account-email");
    expect(sidefoot.match(/data-account-plan/g)?.length).toBe(2);
    expect(sidefoot.match(/data-account-avatar/g)?.length).toBe(2);
    for (const label of ["Tema", "Preferências", "Documentação", "Suporte", "Encerrar sessão"])
      expect(sidefoot).toContain(label);
    // Nome quando existe, e-mail como fallback, nunca a instância.
    expect(HTML_SETTINGS).toContain("account?.name||account?.email");
    expect(HTML_SETTINGS).toContain("account?.avatarUrl");
  });
  it("GitHub/Google buttons in wizard and create-account, in pt/en/es", () => {
    for (const [locale, github, google] of [
      ["pt", "Continuar com GitHub", "Continuar com Google"],
      ["en", "Continue with GitHub", "Continue with Google"],
      ["es", "Continuar con GitHub", "Continuar con Google"],
    ] as const) {
      const html = renderPanel(locale);
      expect(html.split(github).length - 1).toBeGreaterThanOrEqual(2);
      expect(html.split(google).length - 1).toBeGreaterThanOrEqual(2);
      expect(html).toContain('data-oauth-buttons="wizard"');
      expect(html).toContain('data-oauth-buttons="account"');
      expect(html).toContain('data-oauth-provider="github"');
      expect(html).toContain('data-oauth-provider="google"');
    }
    // Olho de senha e criar conta continuam.
    expect(HTML_SETTINGS).toContain('data-eye-toggle="wizardPassword"');
    expect(HTML_SETTINGS).toContain("https://vectora.company/auth/signup");
    // Erros traduzidos por código do Services.
    expect(HTML_SETTINGS).toContain("oauth_error_authorization_denied");
    expect(HTML_SETTINGS).toContain("oauth_error_account_link_requires_verification");
  });
});
