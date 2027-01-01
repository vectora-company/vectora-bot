import {
  vectoraButton, vectoraField, vectoraHeader, vectoraNavGroup,
  vectoraSearch, vectoraSection, vectoraSegmented, vectoraStack,
  vectoraSwitch,
} from "./vectora-render.js";
import { PANEL_PROVIDER_ICONS } from "./panel-provider-icons.js";
import { PANEL_VIEWS } from "./panel-views.js";
import { PANEL_ICONS, panelIcon } from "./panel-icons.js";
import { PANEL_STYLES } from "./panel-styles.js";
import { PANEL_CLIENT } from "./panel-client.js";
import { DECISION_SURFACE_PURPOSE, DECISION_SURFACES, PROVIDER_PRESET_ENDPOINTS, PROVIDER_PRESET_IDS } from "./bot-config.js";
import { m } from "./paraglide/messages.js";
import { baseLocale, locales, type Locale } from "./paraglide/runtime.js";

/** Interface local do painel de controle. */
export function panelLocale(value: string | null | undefined): Locale {
  return locales.find((locale) => locale === value?.toLowerCase().split("-")[0]) ?? baseLocale;
}

const PROVIDER_TITLES = {
  llamacpp: ["provider_llamacpp_title", "provider_llamacpp_desc"],
  ollama: ["provider_ollama_title", "provider_ollama_desc"],
  dmr: ["provider_dmr_title", "provider_dmr_desc"],
  huggingface: ["provider_hf_title", "provider_hf_desc"],
  openrouter: ["provider_openrouter_title", "provider_openrouter_desc"],
  ninerouter: ["provider_ninerouter_title", "provider_ninerouter_desc"],
} as const;


const GITHUB_ICON = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 19c-5 1.5-5-2.5-7-3m14 6v-3.87a3.37 3.37 0 0 0-.94-2.61c3.14-.35 6.44-1.54 6.44-7A5.44 5.44 0 0 0 20 4.77 5.07 5.07 0 0 0 19.91 1S18.73.65 16 2.48a13.38 13.38 0 0 0-7 0C6.27.65 5.09 1 5.09 1A5.07 5.07 0 0 0 5 4.77a5.44 5.44 0 0 0-1.5 3.78c0 5.42 3.3 6.61 6.44 7A3.37 3.37 0 0 0 9 18.13V22"/></svg>`;
const GOOGLE_ICON = `<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="#4285F4" d="M23.5 12.27c0-.85-.08-1.66-.22-2.45H12v4.64h6.45a5.52 5.52 0 0 1-2.39 3.62v3h3.87c2.26-2.09 3.57-5.16 3.57-8.81z"/><path fill="#34A853" d="M12 24c3.24 0 5.96-1.07 7.94-2.91l-3.87-3c-1.07.72-2.45 1.15-4.07 1.15-3.13 0-5.78-2.11-6.73-4.96H1.29v3.1A12 12 0 0 0 12 24z"/><path fill="#FBBC05" d="M5.27 14.28A7.2 7.2 0 0 1 4.89 12c0-.79.14-1.56.38-2.28V6.62H1.29a12 12 0 0 0 0 10.76l3.98-3.1z"/><path fill="#EA4335" d="M12 4.76c1.76 0 3.35.61 4.6 1.8l3.42-3.42A11.98 11.98 0 0 0 12 0 12 12 0 0 0 1.29 6.62l3.98 3.1C6.22 6.87 8.87 4.76 12 4.76z"/></svg>`;

export function renderPanel(locale: Locale): string {
  const t = (key: keyof typeof m) => m[key]({}, { locale });
  const labels = Object.fromEntries(Object.keys(m).map((key) => [key, t(key as keyof typeof m)]));
  const section = (title: keyof typeof m, content: string, description?: keyof typeof m) =>
    vectoraSection(t(title), content, description ? t(description) : undefined);
  const field = (label: keyof typeof m, control: string) =>
    vectoraField(t(label), control, { show: t("show_password"), hide: t("hide_password") });
  // As páginas de providers, modelos e decision models seguem separadas,
  // como destinos distintos no painel do Vectora.
  const providerSection = (id: typeof PROVIDER_PRESET_IDS[number]) => {
    const [title, description] = PROVIDER_TITLES[id];
    return section(title,
      `<div class="flex flex-wrap items-center justify-between gap-3">` +
      `<span class="settings-status" data-tone="neutral" data-provider-status="${id}">${t("provider_status")}</span>` +
      `<span class="text-xs text-muted-foreground" data-provider-key-status="${id}"></span></div>` +
      field("provider_endpoint",
        `<input id="preset-${id}-endpoint" type="url" placeholder="${PROVIDER_PRESET_ENDPOINTS[id]}">`) +
      field("provider_key",
        `<input id="preset-${id}-key" type="password" autocomplete="off" placeholder="${t("api_key")}">`) +
      `<div class="flex flex-wrap items-center gap-2">` +
      `<button type="button" class="button" data-variant="outline" data-provider-key-save="${id}">${t("save_key")}</button>` +
      `<button type="button" class="button" data-variant="ghost" data-provider-key-remove="${id}">${t("remove_key")}</button>` +
      `<button type="button" class="button" data-variant="outline" data-provider-health="${id}">${t("test_connection")}</button></div>` +
      `<p class="text-xs text-muted-foreground">${t("provider_unavailable_help")}</p>` +
      `<div class="flex flex-wrap items-center gap-2">` +
      `<input type="search" id="preset-${id}-filter" placeholder="${t("filter_detected_models")}" aria-label="${t("filter_detected_models")}" class="h-8 min-w-0 flex-1 rounded-md border border-input bg-background px-2 text-sm">` +
      `<button type="button" class="button" data-variant="outline" data-provider-detect="${id}">${t("detect_models")}</button></div>` +
      `<div id="preset-${id}-detected" class="space-y-1.5"></div>` +
      `<div class="flex flex-wrap items-center gap-2">` +
      `<input type="text" id="preset-${id}-manual" placeholder="${t("manual_model")}" aria-label="${t("manual_model")}" class="h-8 min-w-0 flex-1 rounded-md border border-input bg-background px-2 text-sm font-mono">` +
      `<button type="button" class="button" data-variant="outline" data-provider-register-manual="${id}">${t("add")}</button></div>` +
      `<div class="space-y-2 pt-2 border-t">` +
      `<p class="text-xs font-medium text-muted-foreground uppercase tracking-wide">${t("registered_models")}</p>` +
      `<div id="preset-${id}-registered" class="space-y-1.5"></div></div>`, description);
  };
  const decisionSurfaces = DECISION_SURFACES.map((surface) => {
    const key = `surface_${surface}` as keyof typeof m;
    return `<label class="flex items-center gap-2 text-xs text-foreground">` +
      `<input type="checkbox" data-decision-surface="${surface}"> ${t(key)}` +
      `<span class="font-mono text-2xs text-muted-foreground">${DECISION_SURFACE_PURPOSE[surface]}</span></label>`;
  }).join("");
  const encodedLabels = JSON.stringify(labels).replace(/</g, String.fromCharCode(92) + "u003c");
  function renderSidebar() {
    const sidebarViews = PANEL_VIEWS.filter(view => view.surface === "sidebar");
    const groups = [...new Set(sidebarViews.map(view => view.group))];
    return '<nav class="flex-1 min-h-0 overflow-y-auto py-2">' + groups.map(group =>
      vectoraNavGroup(group === "integrations" ? "" : t(group),
        sidebarViews.filter(view => view.group === group).map((view) => ({
          id: view.id, title: t(view.title), icon: view.icon,
        })))).join("") + "</nav>";
  }
  const clientViews = JSON.stringify(PANEL_VIEWS).replace(/</g, String.fromCharCode(92) + "u003c");
  const mobileNav = PANEL_VIEWS.filter(view => view.primary).map(view =>
    '<button data-page="' + view.id + '"><span>' + t(view.title) + '</span></button>'
  ).join("") + '<button data-page="morePage"><span>' + t("more") + '</span></button>';
  const oauthButtons = (context: string) =>
    `<div class="oauth-buttons" data-oauth-buttons="${context}" hidden>` +
    `<button type="button" class="button oauth-button" data-variant="outline" data-oauth-provider="github" data-oauth-context="${context}" hidden>${GITHUB_ICON}<span>${t("continue_github")}</span></button>` +
    `<button type="button" class="button oauth-button" data-variant="outline" data-oauth-provider="google" data-oauth-context="${context}" hidden>${GOOGLE_ICON}<span>${t("continue_google")}</span></button>` +
    `<p class="oauth-status text-xs text-muted-foreground" data-oauth-status="${context}" role="status" aria-live="polite" hidden></p>` +
    `<button type="button" class="button" data-variant="ghost" data-oauth-cancel="${context}" hidden>${t("oauth_cancel")}</button></div>`;
  const createAccount = (context: string) =>
    oauthButtons(context) +
    `<p class="text-xs text-muted-foreground">${t("create_account_help")}</p>` +
    `<a class="button" data-variant="outline" href="https://vectora.company/auth/signup" target="_blank" rel="noopener noreferrer">${t("create_account")} ${panelIcon("ExternalLink")}</a>`;
  return `<!doctype html>
<html lang="${locale}"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${t("panel_title")}</title>
<script data-theme-init>
(function(){var theme="system";try{theme=localStorage.getItem("vectora-panel-theme")||"system"}catch(e){}
var light=theme==="light"||(theme!=="dark"&&matchMedia("(prefers-color-scheme: light)").matches);
document.documentElement.dataset.theme=light?"light":"dark";})();
</script>
<link rel="icon" href="/assets/favicon.ico">
<style>@layer theme,base,legacy,components,utilities;@layer legacy{${PANEL_STYLES}}[hidden]{display:none!important}</style>
<link rel="stylesheet" href="/assets/vectora-ui.css"></head><body>
<div class="shell">
<aside aria-label="${t("navigation")}">
<div class="brand"><img src="/assets/logo.svg" alt="">Vectora Bot</div>
<div class="search"><button type="button" id="openSearch" aria-label="${t("search")}">${panelIcon("Search")}</button>
${vectoraSearch(t("search_category"))}<kbd>Ctrl K</kbd></div>
${renderSidebar()}
<div class="sidefoot">
<div class="instance-menu" id="instanceMenu" hidden>
<div class="menu-heading"><div class="avatar" data-account-avatar></div><div class="account-identity"><span data-account-name>${t("loading")}</span><small data-account-plan></small></div></div>
<hr class="menu-divider">
<div class="theme-row">${t("theme")}<div class="theme-options" role="group" aria-label="${t("theme")}">
<button type="button" data-theme-choice="light" title="${t("light")}">${panelIcon("Sun")}</button>
<button type="button" data-theme-choice="dark" title="${t("dark")}">${panelIcon("Moon")}</button>
<button type="button" data-theme-choice="system" title="${t("system")}">${panelIcon("Monitor")}</button>
</div></div>
<hr class="menu-divider">
<button class="menu-item" id="preferences">${panelIcon("Settings2")} ${t("preferences")}</button>
<a class="menu-item" href="https://docs.vectora.company/pt/vectora-bot/" target="_blank" rel="noopener noreferrer">${panelIcon("BookOpen")} ${t("documentation")} ↗</a>
<a class="menu-item" href="https://github.com/vectora-workspace-ai/vectora-bot/issues" target="_blank" rel="noopener noreferrer">${panelIcon("LifeBuoy")} ${t("support")} ↗</a>
<hr class="menu-divider">
<button class="menu-item" id="signOut">${panelIcon("LogOut")} ${t("logout")}</button>
<hr class="menu-divider">
<div class="menu-version">Vectora Bot · <span id="version">${t("instance")}</span></div>
</div>
<button class="instance-toggle" id="instanceToggle" aria-expanded="false" aria-controls="instanceMenu" aria-label="${t("account_menu")}">
<div class="avatar" data-account-avatar></div><div class="account-identity"><span data-account-name>${t("loading")}</span><small data-account-plan></small></div><span class="chevron">${panelIcon("ChevronsUpDown")}</span>
</button></div>
</aside>
<div class="workspace">
<div class="mobile-top"><span class="mobile-brand">Vectora Bot</span><button id="mobileSearch" type="button">${panelIcon("Search")} <span class="sr-only">${t("search")}</span></button><button data-page="accountPage" type="button" aria-label="${t("account")}"><span class="avatar" data-account-avatar></span></button></div>
<main>
<nav class="workspace-tabs" id="workspaceTabs" aria-label="${t("monitoring")}">
${PANEL_VIEWS.filter(view => view.surface === "workspace-tab" || view.id === "triage").map(view =>
  `<button type="button" class="workspace-tab" data-page="${view.id}">${panelIcon(view.icon)}<span>${t(view.title)}</span></button>`).join("")}
</nav>
<section id="morePage" hidden></section>
${vectoraHeader(t("triage"), t("triage_desc"))}
<section data-view="triage">
<div class="triage-toolbar flex flex-wrap items-center gap-2 mb-3">
<input id="triageSearch" type="search" placeholder="${t("triage_search")}" aria-label="${t("triage_search")}" class="h-8 min-w-0 flex-1 rounded-md border border-border bg-background px-2.5 text-xs">
<select id="triageRepository" aria-label="${t("triage_all_repositories")}" class="h-8 w-auto min-w-36"><option value="">${t("triage_all_repositories")}</option></select>
<button type="button" id="triageRefresh" class="button" data-variant="outline">${panelIcon("RefreshCw")} ${t("triage_refresh")}</button>
</div>
<div class="triage-layout">
<section class="card triage-views"><h2>${t("triage_views")}</h2>
<button type="button" class="triage-filter" data-triage-view="action">${panelIcon("Inbox")}<span>${t("triage_needs_action")}</span><span class="count" id="triageActionCount">0</span></button>
<button type="button" class="triage-filter" data-triage-view="all">${panelIcon("Layers3")}<span>${t("triage_all")}</span><span class="count" id="triageAllCount">0</span></button>
<p class="text-xs text-muted-foreground mt-3" id="triageStatus" role="status" aria-live="polite">${t("loading")}</p></section>
<section class="card triage-results" aria-label="${t("triage")}"><div id="triageList" class="triage-list"></div></section>
<section class="card triage-detail" id="triageDetail" aria-live="polite"><p class="text-sm text-muted-foreground">${t("triage_select_pr")}</p></section>
</div>
</section>
<section data-view="prAutomations" hidden>
<div id="prAutomationSummary" class="space-y-3" aria-live="polite"></div>
</section>
<form id="settings">
${vectoraStack("persona", section("persona", field("name", '<input id="personaName">') +
  field("instructions", '<textarea id="personaInstructions" rows="7"></textarea>'), "persona_help"))}
${vectoraStack("providersPage",
  PROVIDER_PRESET_IDS.map(providerSection).join("") +
  section("ai_models_title", `<p class="text-xs text-muted-foreground">${t("ai_models_desc")}</p>`) +
  section("provider_profiles_title",
  `<div class="flex flex-wrap items-start justify-between gap-3"><p class="text-xs text-muted-foreground">${t("profile_help")}</p>
  ${vectoraButton(t("add_profile"), "addProfile", "outline")}</div><div id="profileList" class="space-y-6"></div>`) +
  section("fallback", field("fallback_lines", '<textarea id="providerFallback" rows="3"></textarea>')))}
${vectoraStack("modelsPage",
  section("chat_primary_title",
    field("provider_url", '<input id="providerBaseUrl" type="url" placeholder="https://api.openai.com/v1">') +
    field("model", '<input id="providerModel">') + `<p class="text-xs text-muted-foreground">${t("credentials")}</p>`, "chat_primary_help") +
  (['embeddings', 'transcription'] as const).map(kind =>
    section(kind === "embeddings" ? "embeddings_title" : "transcription_title",
      field("provider_url", `<input id="${kind}Url" type="url">`) +
      field("model", `<input id="${kind}Model">`) +
      field("protocol", `<input id="${kind}Protocol">`),
      "media_help")).join(""))}
${vectoraStack("decisionModelsPage", section("decision_models_title",
  vectoraSwitch("decisionEnabled", t("decision_enabled")) +
  `<p class="text-xs text-muted-foreground">${t("decision_help")}</p>` +
  field("decision_provider", `<select id="decisionProvider"><option value="laya">Laya</option><option value="llama_server">llama.cpp (llama-server)</option></select>`) +
  field("decision_endpoint", '<input id="decisionEndpoint" type="url" placeholder="http://127.0.0.1:8080">') +
  field("decision_model", '<input id="decisionModel">') +
  field("provider_key", `<input id="decisionKey" type="password" autocomplete="off" placeholder="${t("api_key")}">`) +
  `<div class="flex flex-wrap items-center gap-2">` +
  `<button type="button" class="button" data-variant="outline" id="decisionKeySave">${t("save_key")}</button>` +
  `<button type="button" class="button" data-variant="ghost" id="decisionKeyRemove">${t("remove_key")}</button>` +
  `<span class="text-xs text-muted-foreground" id="decisionKeyStatus"></span></div>` +
  field("decision_mode", `<select id="decisionMode"><option value="shadow">${t("decision_mode_shadow")}</option><option value="advisory">${t("decision_mode_advisory")}</option><option value="enforced">${t("decision_mode_enforced")}</option></select>`) +
  `<p class="text-xs font-medium text-foreground">${t("decision_surfaces")}</p>` +
  `<div class="grid gap-2 sm:grid-cols-2">${decisionSurfaces}</div>` +
  `<div class="flex flex-wrap items-center gap-2">` +
  `<button type="button" class="button" data-variant="outline" id="decisionTest">${t("decision_test")}</button></div>` +
  `<div id="decisionTestResult" class="text-xs text-muted-foreground" aria-live="polite"></div>`,
  "decision_models_desc"))}
${vectoraStack("repositoriesPage", section("repositories",
  field("repo_mode", `<select id="repositoriesMode"><option value="all">${t("all_repos")}</option><option value="selected">${t("selected_repos")}</option></select>`) +
  field("repo_lines", '<textarea id="repositories" rows="6"></textarea>'), "repositories_help") +
  section("repo_overrides", '<div id="repoOverrides"></div>', "repo_overrides_desc"))}
${vectoraStack("generalPage",
  section("appearance",
    `<p class="text-xs text-muted-foreground">${t("theme_segmented_help")}</p>` +
    vectoraSegmented("themeSegmented", [
      { value: "system", label: t("system") },
      { value: "dark", label: t("dark") },
      { value: "light", label: t("light") },
    ], "system", t("theme"))) +
  section("language", field("language", '<select id="locale"><option value="pt">Português</option><option value="en">English</option><option value="es">Español</option></select>')) +
  section("storage", '<div id="storageStats" class="text-xs text-muted-foreground"></div>', "storage_help"))}
${vectoraStack("userPage", section("users",
  field("operator_name_label", '<input id="operatorName">') +
  field("approval_users_label", '<textarea id="approvalUsers" rows="4"></textarea>') +
  `<p class="text-xs text-muted-foreground">${t("operator_readonly")}</p>`, "users_help"))}
${vectoraStack("policy", section("global_rules", field("language", '<input id="language">') +
  field("global_rules", '<textarea id="rules" rows="6"></textarea>'), "tools_help") +
  section("policy", field("daily_tokens", '<input id="tokensPerDay" type="number" min="1">') +
  field("user_tokens", '<input id="tokensPerDayPerUser" type="number" min="1">')))}

</form>
${vectoraStack("accountPage", section("account", `
<p class="text-xs text-muted-foreground" id="accountStatus">${t("loading")}</p>
<div id="accountLogin" class="space-y-3">
${field("email", '<input id="accountEmail" type="email" autocomplete="username">')}
${field("password", '<input id="accountPassword" type="password" autocomplete="current-password">')}
<div class="flex flex-wrap gap-2">${vectoraButton(t("account_login"), "accountConnect")}</div>
${field("account_token", '<input id="accountToken" type="password" autocomplete="off">')}
<div class="flex flex-wrap gap-2">${vectoraButton(t("account_token_login"), "accountTokenConnect", "outline")}</div>
${createAccount("account")}</div>
${vectoraButton(t("account_disconnect"), "accountDisconnect", "outline", true)}`))}

<section data-view="integrationsPage" hidden>
<div class="space-y-4">
<div class="flex items-start justify-between gap-3">
<div class="space-y-0.5">
<p class="text-sm font-medium" id="integrationsSummary">${t("integrations")}</p>
<p class="text-xs text-muted-foreground">${t("integrations_summary_help")}</p>
</div>
</div>
<input id="integrationSearch" type="search" placeholder="${t("integration_search")}" aria-label="${t("integration_search")}" class="h-8 w-full rounded-md border border-border bg-background px-2.5 text-xs">
<div id="integrationList" class="space-y-4"></div>
</div></section>
${vectoraStack("channelsPage", section("channels", '<div id="channels" class="space-y-2"></div>', "channel_restart"))}
<p id="message" role="status" aria-live="polite"></p>
</main></div></div>
<nav class="bottom-nav" aria-label="${t("navigation")}">
${mobileNav}</nav>
<div class="save-bar" id="saveBar" hidden><span id="pendingLabel"></span>
${vectoraButton(t("discard"), "discard", "outline")}${vectoraButton(t("save"), "save")}</div>

<div id="wizard" hidden role="dialog" aria-modal="true" aria-labelledby="wizardTitle" class="lock-screen"><div class="card wizard-card">
<div class="brand"><img src="/assets/logo.svg" alt="">Vectora Bot</div>
<h1 id="wizardTitle">${t("wizard_title")}</h1>
<p class="text-sm text-muted-foreground">${t("wizard_desc")}</p>
${field("email", '<input id="wizardEmail" type="email" autocomplete="username">')}
${field("password", '<input id="wizardPassword" type="password" autocomplete="current-password">')}
${vectoraButton(t("account_login"), "wizardConnect")}
${createAccount("wizard")}
<p class="wizard-or">${t("wizard_or")}</p>
${field("account_token", '<input id="wizardToken" type="password" autocomplete="off">')}
${vectoraButton(t("account_token_login"), "wizardTokenConnect", "outline")}
<p id="wizardError" role="alert" class="text-sm" style="color:var(--destructive,#dc2626)"></p>
</div></div>
<div id="locked" hidden role="dialog" aria-modal="true" class="lock-screen"><div class="card">
<p>${t("signed_out")}</p><button class="action" id="reconnect">${t("reconnect")}</button></div></div>
<dialog id="searchDialog"><input id="searchInput" placeholder="${t("search_page")}" aria-label="${t("search_page")}"><div id="searchResults"></div></dialog>
<script>
let labels=${encodedLabels};
let providerIcons=${JSON.stringify(PANEL_PROVIDER_ICONS)};
let panelIcons=${JSON.stringify(PANEL_ICONS)};
let viewDefinitions=${clientViews};
${PANEL_CLIENT}
</script></body></html>`;
}

export const PANEL_HTML = renderPanel(baseLocale);
