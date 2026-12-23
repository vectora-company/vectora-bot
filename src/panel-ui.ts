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
  // Primitivas equivalentes a SettingsSection e SettingsField do Vectora.
  const section = (title: keyof typeof m, content: string, description?: keyof typeof m) =>
    `<section class="settings-section"><div class="section-heading"><div><h2>${t(title)}</h2>${description ? `<p class="muted">${t(description)}</p>` : ""}</div></div>${content}</section>`;
  const field = (label: keyof typeof m, control: string) =>
    `<label class="settings-field">${t(label)}${control}</label>`;
  const encodedLabels = JSON.stringify(labels).replace(/</g, String.fromCharCode(92) + "u003c");
  function renderSidebar() {
    const groups = [...new Set(PANEL_VIEWS.map(view => view.group))];
    return "<nav>" + groups.map(group =>
      '<div class="group">' + t(group) + '</div>' +
      PANEL_VIEWS.filter(view => view.group === group).map(view =>
        '<button data-page="' + view.id + '"' + (view.id === "overview" ? ' aria-current="page"' : '') +
        '>' + panelIcon(view.icon) + t(view.title) + '</button>').join("")).join("") + "</nav>";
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
<style>${PANEL_STYLES}</style></head><body>
<div class="shell">
<aside aria-label="${t("navigation")}">
<div class="brand"><img src="/assets/logo.svg" alt="">Vectora Bot</div>
<div class="search"><button type="button" id="openSearch" aria-label="${t("search")}">${panelIcon("Search")}</button>
<input id="sidebarSearch" type="search" placeholder="${t("search")}" aria-label="${t("search")}"><kbd>Ctrl K</kbd></div>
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
<a class="menu-item" href="https://github.com/vectora-company/vectora-bot/issues" target="_blank" rel="noopener noreferrer">${panelIcon("LifeBuoy")} ${t("support")} ↗</a>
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
<section id="morePage" hidden></section>
<header><h1 id="title" tabindex="-1">${t("overview")}</h1><p id="subtitle">${t("overview_desc")}</p></header>
<section data-view="overview">
<div class="metrics">
<div class="metric"><span>${t("sessions")}</span><strong id="sessions">—</strong></div>
<div class="metric"><span>${t("queued")}</span><strong id="queued">—</strong></div>
<div class="metric"><span>${t("deliveries")}</span><strong id="undelivered">—</strong></div>
<div class="metric"><span>${t("tokens")}</span><strong id="usage">—</strong></div>
</div>
<div class="settings-section"><h2>${t("health")}</h2><div id="healthStatus" aria-live="polite"></div></div>
<div class="settings-section"><h2>${t("channel_activity")}</h2><div id="channelStatus" class="muted">${t("loading")}</div></div>
<div class="settings-section"><h2>${t("turns")}</h2><div id="turnStatus" class="muted">${t("loading")}</div></div>
</section>
<form id="settings">
<div class="settings-stack" data-view="persona" hidden>
${section("persona", field("name", '<input id="personaName">') +
  field("instructions", '<textarea id="personaInstructions" rows="7"></textarea>'))}
</div>
<section class="settings-stack" data-view="provider" hidden>
<div class="settings-section"><h2>${t("chat_model")}</h2>
<label>${t("provider_url")} <input id="providerBaseUrl" type="url" placeholder="https://api.openai.com/v1"></label>
<label>${t("model")} <input id="providerModel"></label>
<p class="muted">${t("credentials")}</p></div>
${(["embeddings", "transcription"] as const).map(kind => `
<div class="settings-section"><h2>${t(kind === "embeddings" ? "embeddings_title" : "transcription_title")}</h2>
<label>${t("provider_url")} <input id="${kind}Url" type="url"></label>
<label>${t("model")} <input id="${kind}Model"></label>
<label>${t("protocol")} <input id="${kind}Protocol"></label>
<p class="muted">${t("media_help")}</p></div>`).join("")}
</section>
<section class="settings-section" data-view="channelsPage" hidden><h2>${t("channels")}</h2>
<p class="muted">${t("channel_restart")}</p><div id="channels"></div></section>
<div class="settings-stack" data-view="repositoriesPage" hidden>
${section("repositories", field("repo_mode", `<select id="repositoriesMode"><option value="all">${t("all_repos")}</option><option value="selected">${t("selected_repos")}</option></select>`) +
  field("repo_lines", '<textarea id="repositories" rows="6"></textarea>'))}
${section("repo_overrides", '<div id="repoOverrides"></div>', "repo_overrides_desc")}
</div>
<div class="settings-stack" data-view="generalPage" hidden>
${section("appearance", field("theme", `<select id="themeSelect"><option value="system">${t("system")}</option><option value="dark">${t("dark")}</option><option value="light">${t("light")}</option></select>`))}
${section("language", field("language", `<select id="locale"><option value="pt">Português</option><option value="en">English</option><option value="es">Español</option></select>`))}
</div>
<div class="settings-stack" data-view="userPage" hidden>
${section("user", `<p class="muted">${t("operator_readonly")}</p>`)}
</div>
<section class="settings-stack" data-view="providersPage" hidden>
<div class="settings-section"><div class="section-heading"><div><h2>${t("provider_profiles_title")}</h2>
<p class="muted">${t("profile_help")}</p></div>
<button type="button" class="button" data-variant="outline" id="addProfile">${t("add_profile")}</button></div>
<div id="profileList" class="settings-stack"></div></div>
<div class="settings-section"><h2>${t("fallback")}</h2>
<label>${t("fallback_lines")} <textarea id="providerFallback" rows="3"></textarea></label></div></section>
<section class="settings-section" data-view="storagePage" hidden><h2>${t("storage")}</h2><div id="storageStats" class="muted"></div></section>
<section class="settings-section" data-view="memoriesPage" hidden><h2>${t("memories")}</h2>
<label>${t("search_memory")} <input id="memorySearch"></label>
<div id="memoryList" class="muted"></div><button class="button" data-variant="destructive" id="clearMemories" type="button">${t("clear_memories")}</button></section>
<div class="settings-stack" data-view="policy" hidden>
${section("global_rules", field("language", '<input id="language">') +
  field("global_rules", '<textarea id="rules" rows="6"></textarea>'))}
${section("policy", field("daily_tokens", '<input id="tokensPerDay" type="number" min="1">') +
  field("user_tokens", '<input id="tokensPerDayPerUser" type="number" min="1">'))}
</div>

</form>
<section data-view="accountPage" hidden><div class="settings-section"><h2>${t("account")}</h2>
<p class="muted" id="accountStatus">${t("loading")}</p>
<div id="accountLogin">
<label>${t("email")} <input id="accountEmail" type="email" autocomplete="username"></label>
<label>${t("password")} <input id="accountPassword" type="password" autocomplete="current-password"></label>
<p><button class="action" id="accountConnect" type="button">${t("account_login")}</button>
<button class="menu-item" id="accountSkip" type="button" style="width:auto;display:inline-flex">${t("account_self_hosted")}</button></p>
</div>
<button class="menu-item" id="accountDisconnect" type="button" hidden>${t("account_disconnect")}</button>
</div></section>
<section data-view="integrationsPage" hidden>
<input id="integrationSearch" placeholder="${t("integration_search")}" aria-label="${t("integration_search")}" style="margin-bottom:12px">
<div id="integrationList"></div></section>
<p id="message" role="status" aria-live="polite"></p>
</main></div></div>
<nav class="bottom-nav" aria-label="${t("navigation")}">
${mobileNav}</nav>
<div class="save-bar" id="saveBar" hidden><span id="pendingLabel"></span>
<button type="button" id="discard">${t("discard")}</button><button type="button" class="action" id="save">${t("save")}</button></div>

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
