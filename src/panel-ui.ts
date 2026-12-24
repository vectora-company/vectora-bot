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
<style>
:root{color-scheme:dark;--bg:#1d1d1d;--side:#1f1f1f;--panel:#1d1d1d;--surface:#262626;--line:#383838;--text:#ededed;--muted:#a9adaf;--accent:#4da3ff;--hover:#2c2c2c}
*{box-sizing:border-box}
body{margin:0;background:var(--side);color:var(--text);font:14px/1.45 Inter,system-ui,-apple-system,sans-serif}
button,input,textarea,select{font:inherit}
button{cursor:pointer}
.shell{display:grid;grid-template-columns:248px minmax(0,1fr);min-height:100vh}
aside{padding:16px 10px;display:flex;flex-direction:column;gap:12px;position:sticky;top:0;height:100vh;overflow:visible}
.brand{display:flex;align-items:center;gap:9px;padding:2px 8px 8px;font-weight:600;font-size:15px}
.brand img{width:29px;height:29px;object-fit:contain}
.search{display:flex;align-items:center;gap:8px;width:100%;padding:8px 10px;color:var(--muted);background:var(--hover);border:1px solid transparent;border-radius:8px;text-align:left}
.search kbd{margin-left:auto;font:11px system-ui;color:var(--muted)}
nav{display:grid;gap:2px;border-top:1px solid var(--line);padding-top:8px}
.group{font-size:11px;color:var(--muted);padding:12px 10px 4px;font-weight:600}
nav button,.tab{display:flex;align-items:center;gap:10px;text-align:left;border:0;background:transparent;color:var(--text);border-radius:7px;padding:8px 10px;font:inherit}
nav button:hover,nav button[aria-current="page"]{background:var(--hover)}
nav svg,.search svg,.tab svg{width:17px;height:17px;flex:none;stroke:currentColor;fill:none;stroke-width:1.7;stroke-linecap:round;stroke-linejoin:round}
.sidefoot{position:relative;margin-top:auto;border-top:1px solid var(--line);padding:13px 8px;display:flex;align-items:center;gap:10px}
.avatar{width:31px;height:31px;border-radius:50%;display:grid;place-items:center;background:#34383a;color:#d8dadd;font-size:12px;font-weight:600}
.instance-toggle{display:flex;align-items:center;gap:10px;width:100%;text-align:left;background:transparent;border:0;color:var(--text);padding:5px;border-radius:8px}
.instance-toggle:hover,.menu-item:hover{background:var(--hover)}
.chevron{margin-left:auto;color:var(--muted)}
.instance-menu{position:absolute;bottom:64px;left:0;width:240px;padding:8px;background:var(--surface);border:1px solid var(--line);border-radius:12px;box-shadow:0 8px 24px #0004;z-index:5}
.menu-heading{padding:8px;display:flex;align-items:center;gap:10px}
.menu-divider{border:0;border-top:1px solid var(--line);margin:6px 0}
.theme-row{display:flex;align-items:center;justify-content:space-between;padding:8px;gap:5px}
.theme-options{display:flex;background:var(--side);border:1px solid var(--line);border-radius:7px;padding:2px}
.theme-options button{border:0;background:transparent;color:var(--muted);border-radius:5px;padding:4px 8px}
.theme-options button[aria-pressed="true"]{background:var(--hover);color:var(--text)}
.menu-item{display:flex;align-items:center;gap:9px;width:100%;border:0;background:transparent;color:var(--text);text-decoration:none;text-align:left;padding:8px;border-radius:7px}
:root[data-theme="light"]{color-scheme:light;--bg:#f6f7f8;--side:#f0f1f2;--panel:#fafafa;--surface:#fff;--line:#d9dcdf;--text:#202325;--muted:#5b6267;--hover:#e1e4e6}
:root[data-theme="light"] input,:root[data-theme="light"] textarea,:root[data-theme="light"] select{background:#fff}
.sidefoot small{display:block;color:var(--muted);font-size:12px}
.workspace{margin:12px 12px 12px 0;min-width:0;min-height:calc(100vh - 24px);border:1px solid var(--line);border-radius:15px;background:var(--panel);overflow:hidden}
.tabs{display:flex;align-items:center;gap:8px;padding:0 16px;border-bottom:1px solid var(--line);min-height:54px}
.tab{position:relative;border-radius:0;color:var(--muted);height:53px;padding:0 10px}
.tab[aria-selected="true"]{color:var(--text)}
.tab[aria-selected="true"]:after{position:absolute;content:"";height:2px;background:var(--accent);bottom:0;left:0;right:0}
main{max-width:1100px;padding:28px clamp(16px,2.5vw,38px) 48px}
header{margin-bottom:24px}
h1{font-size:19px;letter-spacing:-.025em;line-height:1.3;margin:0 0 4px;font-weight:600}
h2{font-size:15px;margin:0 0 10px;font-weight:600}
p{margin:0 0 8px}.muted,header p{color:var(--muted)}
.card{background:var(--surface);border:1px solid var(--line);border-radius:12px;padding:16px;margin:0 0 16px}
form .card{padding:0;overflow:hidden}
form .card h2{padding:15px 16px;margin:0;border-bottom:1px solid var(--line)}
form .card>p{padding:12px 16px 0;margin:0}
label{display:block;color:var(--text);font-weight:500}
form .card>label, #channels>label{display:grid;grid-template-columns:minmax(130px,1fr) minmax(160px,44%);align-items:center;gap:14px;padding:13px 16px;border-bottom:1px solid var(--line)}
input,textarea,select{min-width:0;width:100%;padding:8px 10px;border:1px solid var(--line);border-radius:8px;background:#1b1d1e;color:var(--text)}
textarea{resize:vertical}
input[type=checkbox]{width:16px;height:16px;accent-color:var(--accent)}
button:focus-visible,input:focus-visible,textarea:focus-visible,select:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
.action{background:#e8e8e8;color:#181a1b;border:0;border-radius:8px;padding:9px 15px;font-weight:600}
.metrics{display:grid;grid-template-columns:repeat(auto-fit,minmax(135px,1fr));gap:10px;margin-bottom:16px}
.metric{background:var(--surface);border:1px solid var(--line);border-radius:12px;padding:15px}
.metric span{display:block;color:var(--muted);font-size:12px}.metric strong{display:block;font-size:24px;font-weight:600;margin-top:6px}
[hidden]{display:none!important}
#message{color:var(--muted);min-height:1.5em;margin-top:12px}
.lock-screen{position:fixed;inset:0;z-index:10;background:var(--panel);display:grid;place-items:center}
dialog{background:var(--side);color:var(--text);border:1px solid var(--line);border-radius:14px;width:min(420px,92vw);padding:14px;box-shadow:0 16px 50px #0008}
dialog::backdrop{background:#0008}
#searchResults{display:grid;gap:3px;margin-top:8px}
#searchResults button{background:transparent;border:0;color:var(--text);text-align:left;padding:8px;border-radius:6px}
#searchResults button:hover,#searchResults button:focus{background:var(--hover)}
@media(max-width:720px){.shell{grid-template-columns:1fr}aside{height:auto;position:static;padding:12px;gap:8px}nav{display:flex;flex-wrap:wrap}nav button{width:auto}.group{display:none}.sidefoot{margin-top:0}.instance-menu{bottom:auto;top:100%;width:min(240px,90vw)}.workspace{margin:0 8px 8px}main{padding:20px 14px}form .card>label,#channels>label{grid-template-columns:1fr;gap:6px}}

.sr-only{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
.mobile-top,.bottom-nav,.save-bar,#morePage{display:none}
#morePage:not([hidden]){display:block}
.workspace{overflow:visible}
main{overflow-wrap:anywhere}
nav button[aria-current="page"]{box-shadow:inset 2px 0 var(--accent)}
.save-bar:not([hidden]){display:flex;align-items:center;gap:8px;background:var(--surface);border:1px solid var(--line);padding:10px;position:fixed;bottom:12px;right:16px;z-index:6;border-radius:10px}
.save-bar button,.mobile-top button{min-height:44px;min-width:44px}
#pendingLabel{flex:1}
@media(min-width:769px) and (max-width:1023px){
 .shell{grid-template-columns:70px minmax(0,1fr)}
 aside{padding:12px 8px}.brand{font-size:0}.brand img{width:30px}
 aside .group,aside .search kbd,aside .sidefoot small,aside .chevron{display:none}
 aside nav button,aside .search{font-size:0;justify-content:center;min-height:44px}
 aside nav button svg,aside .search svg{width:20px;height:20px}
 .sidefoot{padding:4px}.instance-menu{left:0}aside nav .nav-icon{font-size:20px}
}
@media(max-width:768px){
 .shell{display:block;min-height:100dvh}
 .shell>aside{display:none}
 .mobile-top{display:flex;position:sticky;top:0;z-index:5;align-items:center;gap:8px;background:var(--side);padding:env(safe-area-inset-top) 12px 0;border-bottom:1px solid var(--line)}
 .mobile-brand{flex:1;font-weight:600}.mobile-top button,.bottom-nav button,.save-bar button{background:var(--surface);color:var(--text);border:1px solid var(--line);border-radius:8px}
 .workspace{margin:0;border:0;border-radius:0;min-height:calc(100dvh - 60px)}
 main{padding:16px 12px calc(90px + env(safe-area-inset-bottom))}
 .bottom-nav{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));position:fixed;bottom:0;left:0;right:0;z-index:7;background:var(--side);border-top:1px solid var(--line);padding:4px 4px env(safe-area-inset-bottom)}
 .bottom-nav button{display:flex;flex-direction:column;align-items:center;justify-content:center;min-height:52px;border:0;background:transparent;font-size:17px}
 .bottom-nav span{font-size:11px;overflow-wrap:anywhere}
 .bottom-nav button[aria-current="page"]{color:var(--accent);box-shadow:none}
 .save-bar:not([hidden]){bottom:calc(64px + env(safe-area-inset-bottom));left:8px;right:8px}
 body:has(.save-bar:not([hidden])) main{padding-bottom:170px}
 .metrics{grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}
 .metric{padding:10px}.metric strong{font-size:19px}
 form .card>label,#channels>label{grid-template-columns:1fr;gap:6px}
 input,textarea,select{min-height:44px;font-size:16px}
 html{scroll-padding-top:68px;scroll-padding-bottom:160px}
 .tabs,.search kbd{display:none}
}
@media(prefers-reduced-motion:reduce){*{scroll-behavior:auto!important;animation:none!important}}
</style></head><body>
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
