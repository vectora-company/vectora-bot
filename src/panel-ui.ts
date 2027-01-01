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
  const encodedLabels = JSON.stringify(labels).replace(/</g, String.fromCharCode(92) + "u003c");
  function renderSidebar() {
    const groups = [...new Set(PANEL_VIEWS.map(view => view.group))];
    return '<nav class="flex-1 min-h-0 overflow-y-auto py-2">' + groups.map(group =>
      vectoraNavGroup(t(group), PANEL_VIEWS.filter(view => view.group === group).map(view => ({
        id: view.id, title: t(view.title), icon: panelIcon(view.icon),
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
${vectoraSearch(t("search"))}<kbd>Ctrl K</kbd></div>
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
${vectoraStack("provider", section("chat_model",
  field("provider_url", '<input id="providerBaseUrl" type="url" placeholder="https://api.openai.com/v1">') +
  field("model", '<input id="providerModel">') + `<p class="text-xs text-muted-foreground">${t("credentials")}</p>`) +
  (["embeddings", "transcription"] as const).map(kind =>
    section(kind === "embeddings" ? "embeddings_title" : "transcription_title",
      field("provider_url", `<input id="${kind}Url" type="url">`) +
      field("model", `<input id="${kind}Model">`) +
      field("protocol", `<input id="${kind}Protocol">`),
      "media_help")).join(""))}
${vectoraStack("channelsPage", section("channels",
  `<p class="text-xs text-muted-foreground">${t("channel_restart")}</p><div id="channels"></div>`))}
${vectoraStack("repositoriesPage", section("repositories",
  field("repo_mode", `<select id="repositoriesMode"><option value="all">${t("all_repos")}</option><option value="selected">${t("selected_repos")}</option></select>`) +
  field("repo_lines", '<textarea id="repositories" rows="6"></textarea>')) +
  section("repo_overrides", '<div id="repoOverrides"></div>', "repo_overrides_desc"))}
${vectoraStack("generalPage", section("appearance", field("theme", `<select id="themeSelect"><option value="system">${t("system")}</option><option value="dark">${t("dark")}</option><option value="light">${t("light")}</option></select>`)) +
  section("language", field("language", '<select id="locale"><option value="pt">Português</option><option value="en">English</option><option value="es">Español</option></select>')))}
${vectoraStack("userPage", section("user", `<p class="text-xs text-muted-foreground">${t("operator_readonly")}</p>`))}
${vectoraStack("providersPage", section("provider_profiles_title",
  `<div class="flex flex-wrap items-start justify-between gap-3"><p class="text-xs text-muted-foreground">${t("profile_help")}</p>
  ${vectoraButton(t("add_profile"), "addProfile", "outline")}</div><div id="profileList" class="space-y-6"></div>`) +
  section("fallback", field("fallback_lines", '<textarea id="providerFallback" rows="3"></textarea>')))}
${vectoraStack("storagePage", section("storage", '<div id="storageStats" class="text-xs text-muted-foreground"></div>'))}
${vectoraStack("memoriesPage", section("memories",
  field("search_memory", '<input id="memorySearch">') +
  '<div id="memoryList" class="text-xs text-muted-foreground"></div>' +
  vectoraButton(t("clear_memories"), "clearMemories", "destructive")))}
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
<div class="flex flex-wrap gap-2">${vectoraButton(t("account_login"), "accountConnect")}
${vectoraButton(t("account_self_hosted"), "accountSkip", "ghost")}</div></div>
${vectoraButton(t("account_disconnect"), "accountDisconnect", "outline", true)}`))}

<section data-view="integrationsPage" hidden>
<input id="integrationSearch" placeholder="${t("integration_search")}" aria-label="${t("integration_search")}" style="margin-bottom:12px">
<div id="integrationList"></div></section>
<p id="message" role="status" aria-live="polite"></p>
</main></div></div>
<nav class="bottom-nav" aria-label="${t("navigation")}">
${mobileNav}</nav>
<div class="save-bar" id="saveBar" hidden><span id="pendingLabel"></span>
${vectoraButton(t("discard"), "discard", "outline")}${vectoraButton(t("save"), "save")}</div>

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
