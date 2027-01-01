import { vectoraButton, vectoraField, vectoraHeader, vectoraMetric, vectoraNavGroup, vectoraSearch, vectoraSection, vectoraStack, vectoraStatusTemplate } from "./vectora-render.js";
import { PANEL_PROVIDER_ICONS } from "./panel-provider-icons.js";
import { PANEL_VIEWS } from "./panel-views.js";
import { panelIcon } from "./panel-icons.js";
import { PANEL_STYLES } from "./panel-styles.js";
import { PANEL_CLIENT } from "./panel-client.js";
import { m } from "./paraglide/messages.js";
import { baseLocale, locales, type Locale } from "./paraglide/runtime.js";

/** Interface local do painel de controle. */
export function panelLocale(value: string | null | undefined): Locale {
  return locales.find((locale) => locale === value?.toLowerCase().split("-")[0]) ?? baseLocale;
}

export function renderPanel(locale: Locale): string {
  const t = (key: keyof typeof m) => m[key]({}, { locale });
  const labels = Object.fromEntries(Object.keys(m).map((key) => [key, t(key as keyof typeof m)]));
  const section = (title: keyof typeof m, content: string, description?: keyof typeof m) =>
    vectoraSection(t(title), content, description ? t(description) : undefined);
  const field = (label: keyof typeof m, control: string) => vectoraField(t(label), control);
  // Página IA e Decision Models unificada como Bruno definiu: providers/
  // routers do Vectora primeiro, IA Models e Decision Models depois.
  // Providers sem backend no Bot mostram o estado honesto de indisponível.
  const providerSection = (title: keyof typeof m, description: keyof typeof m, endpoint: string) =>
    section(title,
      `<div class="flex flex-wrap items-center justify-between gap-3"><span class="settings-status" data-tone="warning">${t("provider_unavailable")}</span>` +
      `<span class="font-mono text-xs text-muted-foreground">${endpoint}</span></div>` +
      `<p class="text-xs text-muted-foreground">${t("provider_unavailable_help")}</p>` +
      `<div class="flex flex-wrap items-center gap-2"><input type="search" disabled placeholder="${t("filter_detected_models")}" aria-label="${t("filter_detected_models")}" class="h-8 min-w-0 flex-1 rounded-md border border-input bg-background px-2 text-sm">` +
      `<button type="button" disabled class="button" data-variant="outline">${t("detect_models")}</button></div>` +
      `<p class="text-2xs font-medium uppercase tracking-wide text-muted-foreground">${t("registered_models")}</p>` +
      `<p class="text-xs text-muted-foreground">${t("registered_models_empty")}</p>`, description);
  const decisionSurfaces = (["surface_hitl","surface_subagents","surface_plan_mode","surface_kanban","surface_browser","surface_mcp","surface_terminal","surface_network","surface_background","surface_connectors"] as const)
    .map(key => `<label class="flex items-center gap-2 text-xs text-foreground"><input type="checkbox" disabled> ${t(key)}</label>`).join("");
  const encodedLabels = JSON.stringify(labels).replace(/</g, String.fromCharCode(92) + "u003c");
  function renderSidebar() {
    const groups = [...new Set(PANEL_VIEWS.map(view => view.group))];
    return '<nav class="flex-1 min-h-0 overflow-y-auto py-2">' + groups.map(group =>
      vectoraNavGroup(group === "integrations" ? "" : t(group),
        PANEL_VIEWS.filter(view => view.group === group).map((view, index) => ({
          id: view.id, title: t(view.title), icon: panelIcon(view.icon),
          sub: group === "integrations" && index > 0,
          emphasis: group === "integrations" && index === 0,
        })))).join("") + "</nav>";
  }
  const clientViews = JSON.stringify(PANEL_VIEWS).replace(/</g, String.fromCharCode(92) + "u003c");
  const mobileNav = PANEL_VIEWS.filter(view => view.primary).map(view =>
    '<button data-page="' + view.id + '">' + panelIcon(view.icon) + '<span>' + t(view.title) + '</span></button>'
  ).join("") + '<button data-page="morePage">' + panelIcon("Ellipsis") + '<span>' + t("more") + '</span></button>';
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
<div class="menu-heading"><div class="avatar">VB</div><div>Vectora Bot<small>${t("local")}</small></div></div>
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
</div>
<button class="instance-toggle" id="instanceToggle" aria-expanded="false" aria-controls="instanceMenu">
<div class="avatar">VB</div><div>Vectora Bot<small>${t("local")} · <span id="version">${t("instance")}</span></small></div><span class="chevron">${panelIcon("ChevronsUpDown")}</span>
</button></div>
</aside>
<div class="workspace">
<div class="mobile-top"><span class="mobile-brand">Vectora Bot</span><button id="mobileSearch" type="button">${panelIcon("Search")} <span class="sr-only">${t("search")}</span></button><button data-page="accountPage" type="button" aria-label="${t("account")}">VB</button></div>
<main>
<template id="healthRowTemplates">${vectoraStatusTemplate()}</template>
<section id="morePage" hidden></section>
${vectoraHeader(t("overview"), t("overview_desc"))}
<section data-view="overview">
<div class="metrics">
${vectoraMetric(t("sessions"), "sessions")}
${vectoraMetric(t("queued"), "queued")}
${vectoraMetric(t("deliveries"), "undelivered")}
${vectoraMetric(t("tokens"), "usage")}
</div>
${section("health", '<div id="healthStatus" aria-live="polite" class="space-y-2"></div>')}
${section("channel_activity", `<div id="channelStatus" class="text-xs text-muted-foreground">${t("loading")}</div>`)}
${section("turns", `<div id="turnStatus" class="text-xs text-muted-foreground">${t("loading")}</div>`)}
</section>
<form id="settings">
${vectoraStack("persona", section("persona", field("name", '<input id="personaName">') +
  field("instructions", '<textarea id="personaInstructions" rows="7"></textarea>')))}
${vectoraStack("provider",
  providerSection("provider_llamacpp_title", "provider_llamacpp_desc", "http://127.0.0.1:18080/v1") +
  providerSection("provider_ollama_title", "provider_ollama_desc", "http://127.0.0.1:11434") +
  providerSection("provider_dmr_title", "provider_dmr_desc", "http://127.0.0.1:12434") +
  providerSection("provider_hf_title", "provider_hf_desc", "huggingface.co") +
  providerSection("provider_openrouter_title", "provider_openrouter_desc", "https://openrouter.ai/api/v1") +
  providerSection("provider_ninerouter_title", "provider_ninerouter_desc", "http://localhost:20128/v1") +
  section("ai_models_title", `<p class="text-xs text-muted-foreground">${t("ai_models_desc")}</p>`) +
  section("chat_primary_title",
  field("provider_url", '<input id="providerBaseUrl" type="url" placeholder="https://api.openai.com/v1">') +
  field("model", '<input id="providerModel">') + `<p class="text-xs text-muted-foreground">${t("credentials")}</p>`, "chat_primary_help") +
  section("provider_profiles_title",
  `<div class="flex flex-wrap items-start justify-between gap-3"><p class="text-xs text-muted-foreground">${t("profile_help")}</p>
  ${vectoraButton(t("add_profile"), "addProfile", "outline")}</div><div id="profileList" class="space-y-6"></div>`) +
  section("fallback", field("fallback_lines", '<textarea id="providerFallback" rows="3"></textarea>')) +
  section("decision_models_title",
  `<div class="flex flex-wrap items-center justify-between gap-3"><span class="settings-status" data-tone="warning">${t("provider_unavailable")}</span></div>` +
  `<p class="text-xs text-muted-foreground">${t("decision_models_unavailable")}</p>` +
  `<p class="text-xs font-medium text-foreground">${t("decision_surfaces")}</p>` +
  `<div class="grid gap-2 sm:grid-cols-2">${decisionSurfaces}</div>`, "decision_models_desc") +
  (["embeddings", "transcription"] as const).map(kind =>
    section(kind === "embeddings" ? "embeddings_title" : "transcription_title",
      field("provider_url", `<input id="${kind}Url" type="url">`) +
      field("model", `<input id="${kind}Model">`) +
      field("protocol", `<input id="${kind}Protocol">`),
      "media_help")).join(""))}
${vectoraStack("repositoriesPage", section("repositories",
  field("repo_mode", `<select id="repositoriesMode"><option value="all">${t("all_repos")}</option><option value="selected">${t("selected_repos")}</option></select>`) +
  field("repo_lines", '<textarea id="repositories" rows="6"></textarea>')) +
  section("repo_overrides", '<div id="repoOverrides"></div>', "repo_overrides_desc"))}
${vectoraStack("generalPage", section("appearance", field("theme", `<select id="themeSelect"><option value="system">${t("system")}</option><option value="dark">${t("dark")}</option><option value="light">${t("light")}</option></select>`)) +
  section("language", field("language", '<select id="locale"><option value="pt">Português</option><option value="en">English</option><option value="es">Español</option></select>')) +
  section("storage", '<div id="storageStats" class="text-xs text-muted-foreground"></div>'))}
${vectoraStack("userPage", section("users", `<p class="text-xs text-muted-foreground">${t("operator_readonly")}</p>`))}
${vectoraStack("policy", section("global_rules", field("language", '<input id="language">') +
  field("global_rules", '<textarea id="rules" rows="6"></textarea>')) +
  section("policy", field("daily_tokens", '<input id="tokensPerDay" type="number" min="1">') +
  field("user_tokens", '<input id="tokensPerDayPerUser" type="number" min="1">')))}

</form>
${vectoraStack("accountPage", section("account", `
<p class="text-xs text-muted-foreground" id="accountStatus">${t("loading")}</p>
<div id="accountLogin" class="space-y-3">
${field("email", '<input id="accountEmail" type="email">')}
${field("password", '<input id="accountPassword" type="password">')}
<div class="flex flex-wrap gap-2">${vectoraButton(t("account_login"), "accountConnect")}</div>
${field("account_token", '<input id="accountToken" type="password" autocomplete="off">')}
<div class="flex flex-wrap gap-2">${vectoraButton(t("account_token_login"), "accountTokenConnect", "outline")}</div></div>
${vectoraButton(t("account_disconnect"), "accountDisconnect", "outline", true)}`))}

<section data-view="integrationsPage" hidden>
${section("channels", `<p class="text-xs text-muted-foreground">${t("channel_restart")}</p><div id="channels"></div>`)}
<input id="integrationSearch" placeholder="${t("integration_search")}" aria-label="${t("integration_search")}" style="margin-bottom:12px">
<div id="integrationList"></div></section>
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
let viewDefinitions=${clientViews};
${PANEL_CLIENT}
</script></body></html>`;
}

export const PANEL_HTML = renderPanel(baseLocale);
