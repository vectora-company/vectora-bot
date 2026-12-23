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
  const encodedLabels = JSON.stringify(labels).replace(/</g, String.fromCharCode(92) + "u003c");
  return `<!doctype html>
<html lang="${locale}"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${t("panel_title")}</title>
<link rel="icon" href="/assets/favicon.ico">
<style>${PANEL_STYLES}</style></head><body>
<div class="shell">
<aside aria-label="${t("navigation")}">
<div class="brand"><img src="/assets/logo.svg" alt="">Vectora Bot</div>
<button class="search" id="openSearch"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><circle cx="10" cy="10" r="6"/><path d="m15 15 5 5"/></svg>${t("search")} <kbd>Ctrl K</kbd></button>
<nav>
<div class="group">${t("monitoring")}</div>
<button data-page="overview" aria-current="page"><svg viewBox="0 0 24 24"><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/></svg>${t("overview")}</button>
<div class="group">${t("preferences")}</div>
<button data-page="generalPage">${t("general")}</button>
<button data-page="userPage">${t("user")}</button>
<div class="group">${t("settings")}</div>
<button data-page="persona"><svg viewBox="0 0 24 24"><circle cx="12" cy="8" r="4"/><path d="M4 21v-2a8 8 0 0 1 16 0v2"/></svg>${t("persona")}</button>
<button data-page="provider"><svg viewBox="0 0 24 24"><path d="M12 2 3 7v10l9 5 9-5V7zM3 7l9 5 9-5M12 12v10"/></svg>${t("models")}</button>
<button data-page="channelsPage"><svg viewBox="0 0 24 24"><path d="M4 4h16v12H9l-5 4z"/></svg>${t("channels")}</button>
<button data-page="repositoriesPage"><svg viewBox="0 0 24 24"><path d="M3 6h7l2 2h9v12H3z"/></svg>${t("repositories")}</button>
<button data-page="accountPage"><svg viewBox="0 0 24 24"><circle cx="12" cy="8" r="4"/><path d="M4 21v-2a8 8 0 0 1 16 0v2"/></svg>${t("account")}</button>
<button data-page="integrationsPage"><svg viewBox="0 0 24 24"><path d="M9 15l6-6M11 5l2-2a4 4 0 0 1 6 6l-2 2M13 19l-2 2a4 4 0 0 1-6-6l2-2"/></svg>${t("integrations")}</button>
<button data-page="providersPage">${t("providers")}</button>
<button data-page="memoriesPage">${t("memories")}</button>
<button data-page="storagePage">${t("storage")}</button>
<button data-page="policy"><svg viewBox="0 0 24 24"><path d="M12 2 4 5v7c0 5 4 8 8 10 4-2 8-5 8-10V5zM8 12l3 3 5-6"/></svg>${t("policy")}</button>
</nav>
<div class="sidefoot">
<div class="instance-menu" id="instanceMenu" hidden>
<div class="menu-heading"><div class="avatar">VB</div><div>Vectora Bot<small>${t("local")}</small></div></div>
<hr class="menu-divider">
<div class="theme-row">${t("theme")}<div class="theme-options" role="group" aria-label="${t("theme")}">
<button type="button" data-theme-choice="light" title="${t("light")}">☼</button>
<button type="button" data-theme-choice="dark" title="${t("dark")}">☾</button>
<button type="button" data-theme-choice="system" title="${t("system")}">▣</button>
</div></div>
<hr class="menu-divider">
<button class="menu-item" id="preferences">⚙ &nbsp; ${t("preferences")}</button>
<a class="menu-item" href="https://docs.vectora.company/pt/vectora-bot/" target="_blank" rel="noopener noreferrer">▤ &nbsp; ${t("documentation")} ↗</a>
<a class="menu-item" href="https://github.com/vectora-company/vectora-bot/issues" target="_blank" rel="noopener noreferrer">◇ &nbsp; ${t("support")} ↗</a>
<hr class="menu-divider">
<button class="menu-item" id="signOut">⇥ &nbsp; ${t("logout")}</button>
</div>
<button class="instance-toggle" id="instanceToggle" aria-expanded="false" aria-controls="instanceMenu">
<div class="avatar">VB</div><div>Vectora Bot<small>${t("local")} · <span id="version">${t("instance")}</span></small></div><span class="chevron">⌃</span>
</button></div>
</aside>
<div class="workspace">
<div class="mobile-top"><span class="mobile-brand">Vectora Bot</span><button id="mobileSearch" type="button">⌕ <span class="sr-only">${t("search")}</span></button><button data-page="accountPage" type="button" aria-label="${t("account")}">VB</button></div>
<main>
<section id="morePage" hidden></section>
<header><h1 id="title">${t("overview")}</h1><p id="subtitle">${t("overview_desc")}</p></header>
<section data-view="overview">
<div class="metrics">
<div class="metric"><span>${t("sessions")}</span><strong id="sessions">—</strong></div>
<div class="metric"><span>${t("queued")}</span><strong id="queued">—</strong></div>
<div class="metric"><span>${t("deliveries")}</span><strong id="undelivered">—</strong></div>
<div class="metric"><span>${t("tokens")}</span><strong id="usage">—</strong></div>
</div>
<div class="card"><h2>${t("health")}</h2><div id="healthStatus" aria-live="polite"></div></div>
<div class="card"><h2>${t("channel_activity")}</h2><div id="channelStatus" class="muted">${t("loading")}</div></div>
<div class="card"><h2>${t("turns")}</h2><div id="turnStatus" class="muted">${t("loading")}</div></div>
</section>
<form id="settings">
<section class="card" data-view="persona" hidden><h2>${t("persona")}</h2>
<label>${t("name")} <input id="personaName"></label>
<label>${t("instructions")} <textarea id="personaInstructions" rows="7"></textarea></label>
</section>
<section class="card" data-view="provider" hidden><h2>${t("models")}</h2>
<label>${t("provider_url")} <input id="providerBaseUrl" placeholder="https://api.openai.com/v1"></label>
<label>${t("model")} <input id="providerModel"></label>
<label>${t("embeddings")} <input id="embeddings"></label><label>${t("transcription")} <input id="transcription"></label><p class="muted">${t("credentials")}</p></section>
<section class="card" data-view="channelsPage" hidden><h2>${t("channels")}</h2>
<p class="muted">${t("channel_restart")}</p><div id="channels"></div></section>
<section class="card" data-view="repositoriesPage" hidden><h2>${t("repositories")}</h2>
<label>${t("repo_mode")} <select id="repositoriesMode"><option value="all">${t("all_repos")}</option><option value="selected">${t("selected_repos")}</option></select></label>
<label>${t("repo_lines")} <textarea id="repositories" rows="6"></textarea></label>
<h2 style="padding:15px 16px 0">${t("repo_overrides")}</h2>
<p class="muted">${t("repo_overrides_desc")}</p>
<div id="repoOverrides"></div></section>
<section class="card" data-view="generalPage" hidden><h2>${t("general")}</h2>
<label>${t("appearance")} · ${t("theme")} <select id="themeSelect"><option value="system">${t("system")}</option><option value="dark">${t("dark")}</option><option value="light">${t("light")}</option></select></label>
<label>${t("language")} <select id="locale"><option value="pt">Português</option><option value="en">English</option><option value="es">Español</option></select></label></section>
<section class="card" data-view="userPage" hidden><h2>${t("user")}</h2>
<p class="muted">${t("operator_readonly")}</p></section>
<section class="card" data-view="providersPage" hidden><h2>${t("providers")}</h2>
<label>${t("profiles")} <textarea id="providerProfiles" rows="6"></textarea></label>
<label>${t("fallback")} <textarea id="providerFallback" rows="3"></textarea></label></section>
<section class="card" data-view="storagePage" hidden><h2>${t("storage")}</h2><div id="storageStats" class="muted"></div></section>
<section class="card" data-view="memoriesPage" hidden><h2>${t("memories")}</h2>
<label>${t("search_memory")} <input id="memorySearch"></label>
<div id="memoryList" class="muted"></div><button id="clearMemories" type="button">${t("clear_memories")}</button></section>
<section class="card" data-view="policy" hidden><h2>${t("policy")}</h2>
<label>${t("language")} <input id="language"></label>
<label>${t("global_rules")} <textarea id="rules" rows="6"></textarea></label>
<label>${t("daily_tokens")} <input id="tokensPerDay" type="number" min="1" placeholder="${t("unlimited")}"></label>
<label>${t("user_tokens")} <input id="tokensPerDayPerUser" type="number" min="1"></label></section>

</form>
<section data-view="accountPage" hidden><div class="card"><h2>${t("account")}</h2>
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
<button data-page="overview">⌂ <span>${t("overview")}</span></button>
<button data-page="channelsPage">▤ <span>${t("channels")}</span></button>
<button data-page="integrationsPage">◇ <span>${t("integrations")}</span></button>
<button data-page="morePage">••• <span>${t("more")}</span></button></nav>
<div class="save-bar" id="saveBar" hidden><span id="pendingLabel"></span>
<button type="button" id="discard">${t("discard")}</button><button type="button" class="action" id="save">${t("save")}</button></div>

<div id="locked" hidden role="dialog" aria-modal="true" class="lock-screen"><div class="card">
<p>${t("signed_out")}</p><button class="action" id="reconnect">${t("reconnect")}</button></div></div>
<dialog id="searchDialog"><input id="searchInput" placeholder="${t("search_page")}" aria-label="${t("search_page")}"><div id="searchResults"></div></dialog>
<script>
let labels=${encodedLabels};
${PANEL_CLIENT}
</script></body></html>`;
}

export const PANEL_HTML = renderPanel(baseLocale);
