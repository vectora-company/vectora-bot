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
<div class="tabs" role="tablist" aria-label="${t("panel_area")}">
<button class="tab" data-tab="overview" role="tab" aria-selected="true">${t("overview")}</button>
<button class="tab" data-tab="settings" role="tab" aria-selected="false">${t("settings")}</button>
<select id="locale" aria-label="${t("language")}" style="width:auto;margin-left:auto">
<option value="pt" ${locale === "pt" ? "selected" : ""}>Português</option>
<option value="en" ${locale === "en" ? "selected" : ""}>English</option>
<option value="es" ${locale === "es" ? "selected" : ""}>Español</option></select>
</div>
<main>
<header><h1 id="title">${t("overview")}</h1><p id="subtitle">${t("overview_desc")}</p></header>
<section data-view="overview">
<div class="metrics">
<div class="metric"><span>${t("sessions")}</span><strong id="sessions">—</strong></div>
<div class="metric"><span>${t("queued")}</span><strong id="queued">—</strong></div>
<div class="metric"><span>${t("deliveries")}</span><strong id="undelivered">—</strong></div>
<div class="metric"><span>${t("tokens")}</span><strong id="usage">—</strong></div>
</div>
<div class="card"><h2>${t("channel_activity")}</h2><div id="channelStatus" class="muted">${t("loading")}</div></div>
<div class="card"><h2>${t("turns")}</h2><div id="turnStatus" class="muted">${t("loading")}</div></div>
</section>
<form id="settings">
<section class="card" data-view="persona" hidden><h2>${t("persona")}</h2>
<label>${t("name")} <input id="personaName"></label>
<label>${t("instructions")} <textarea id="personaInstructions" rows="7"></textarea></label>
<label>${t("language")} <input id="language"></label></section>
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
<label>${t("appearance")} · ${t("theme")} <select id="themeSelect"><option value="dark">${t("dark")}</option><option value="light">${t("light")}</option></select></label>
<label>${t("timezone")} <input id="timezone"></label>
<label>${t("language")} <input id="generalLanguage"></label></section>
<section class="card" data-view="userPage" hidden><h2>${t("user")}</h2>
<label>${t("operator_name")} <input id="operatorName"></label>
<label>${t("approval_users")} <textarea id="approvalUsers" rows="4"></textarea></label></section>
<section class="card" data-view="providersPage" hidden><h2>${t("providers")}</h2>
<label>${t("profiles")} <textarea id="providerProfiles" rows="6"></textarea></label>
<label>${t("fallback")} <input id="providerFallback"></label>
<p class="muted">llama.cpp · Ollama · Docker Model Runner · Hugging Face · OpenRouter · 9router</p></section>
<section class="card" data-view="storagePage" hidden><h2>${t("storage")}</h2>
<label>${t("retention_days")} <input id="storageRetention" type="number" min="1"></label>
<p class="muted">${t("backup_cli")}</p><div id="storageStats" class="muted">${t("loading")}</div></section>
<section class="card" data-view="memoriesPage" hidden><h2>${t("memories")}</h2>
<label>${t("memory_enabled")} <input id="memoryEnabled" type="checkbox"></label>
<label>${t("retention_days")} <input id="memoryRetention" type="number" min="1"></label>
<label>${t("search_memory")} <input id="memorySearch"></label>
<div id="memoryList" class="muted" style="padding:12px 16px"></div>
<p style="padding:0 16px 12px"><button class="menu-item" id="clearMemories" type="button">${t("clear_memories")}</button></p></section>
<section class="card" data-view="policy" hidden><h2>${t("policy")}</h2>
<label>${t("global_rules")} <textarea id="rules" rows="6"></textarea></label>
<label>${t("daily_tokens")} <input id="tokensPerDay" type="number" min="1" placeholder="${t("unlimited")}"></label>
<label>${t("user_tokens")} <input id="tokensPerDayPerUser" type="number" min="1"></label></section>
<button class="action" id="save" type="submit" hidden>${t("save")}</button>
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
<p id="message" role="status"></p>
</main></div></div>
<div id="locked" hidden role="dialog" aria-modal="true" class="lock-screen"><div class="card">
<p>${t("signed_out")}</p><button class="action" id="reconnect">${t("reconnect")}</button></div></div>
<dialog id="searchDialog"><input id="searchInput" placeholder="${t("search_page")}" aria-label="${t("search_page")}"><div id="searchResults"></div></dialog>
<script>
const labels=${encodedLabels};
let csrf="", config=null, page="overview", repoDraft={}, previousNames=new Set();
const $=id=>document.getElementById(id);
const pages={
 overview:[labels.overview,labels.overview_desc],
 persona:[labels.persona,labels.persona_desc],
 provider:[labels.models,labels.models_desc],
 channelsPage:[labels.channels,labels.channels_desc],
 repositoriesPage:[labels.repositories,labels.repositories_desc],
 policy:[labels.policy,labels.policy_desc],
 accountPage:[labels.account,labels.account_desc],
 integrationsPage:[labels.integrations,labels.integrations_desc],
 generalPage:[labels.general,labels.general_desc], userPage:[labels.user,labels.user_desc],
 providersPage:[labels.providers,labels.providers_desc], storagePage:[labels.storage,labels.storage_desc],
 memoriesPage:[labels.memories,labels.memories_desc]
};
function navigate(next){
 if(!pages[next])return;
 page=next;$("title").textContent=pages[next][0];$("subtitle").textContent=pages[next][1];
 document.querySelectorAll("[data-view]").forEach(el=>el.hidden=el.dataset.view!==next);
 document.querySelectorAll("[data-page]").forEach(el=>{
  if(el.dataset.page===next)el.setAttribute("aria-current","page");else el.removeAttribute("aria-current");
 });
 document.querySelectorAll("[data-tab]").forEach(el=>el.setAttribute("aria-selected",String(el.dataset.tab===(next==="overview"?"overview":"settings"))));
 $("save").hidden=["overview","accountPage","integrationsPage"].includes(next);$("message").textContent="";
 if(next==="storagePage")loadStorage().catch(()=>{});
 if(next==="memoriesPage")loadMemories().catch(()=>{});
}
document.querySelectorAll("[data-page]").forEach(el=>el.onclick=()=>navigate(el.dataset.page));
document.querySelectorAll("[data-tab]").forEach(el=>el.onclick=()=>navigate(el.dataset.tab==="overview"?"overview":"persona"));
$("locale").onchange=()=>{const url=new URL(location.href);url.searchParams.set("lang",$("locale").value);location.href=url.toString()};
const menu=$("instanceMenu"), toggle=$("instanceToggle");
function closeMenu(){menu.hidden=true;toggle.setAttribute("aria-expanded","false")}
toggle.onclick=()=>{menu.hidden=!menu.hidden;toggle.setAttribute("aria-expanded",String(!menu.hidden))};
document.addEventListener("click",e=>{if(!menu.contains(e.target)&&!toggle.contains(e.target))closeMenu()});
document.addEventListener("keydown",e=>{if(e.key==="Escape")closeMenu()});
const media=matchMedia("(prefers-color-scheme: light)");
let theme="dark";
try{theme=localStorage.getItem("vectora-panel-theme")||"dark"}catch{}
function applyTheme(){
 if(!["light","dark"].includes(theme))theme="dark";
 document.documentElement.dataset.theme=theme;
 document.querySelectorAll("[data-theme-choice]").forEach(el=>el.setAttribute("aria-pressed",String(el.dataset.themeChoice===theme)));
}
document.querySelectorAll("[data-theme-choice]").forEach(el=>el.onclick=()=>{
 theme=el.dataset.themeChoice;try{localStorage.setItem("vectora-panel-theme",theme)}catch{}applyTheme();
});
applyTheme();
$("preferences").onclick=()=>{closeMenu();navigate("generalPage")};
$("signOut").onclick=async()=>{
 try{await api("/api/logout",{method:"POST"});csrf="";config=null;closeMenu();
  $("locked").hidden=false;
 }catch(e){$("message").textContent=labels.connection_error+": "+e.message}
};
$("reconnect").onclick=()=>{$("locked").hidden=true;connect()};
const dialog=$("searchDialog");
function searchPages(){
 const q=$("searchInput").value.toLocaleLowerCase("pt-BR").trim();
 $("searchResults").replaceChildren();
 for(const [key,[title]] of Object.entries(pages)){
  if(!title.toLocaleLowerCase("pt-BR").includes(q))continue;
  const button=document.createElement("button");button.textContent=title;
  button.onclick=()=>{navigate(key);dialog.close()};$("searchResults").append(button);
 }
}
function openSearch(){ $("searchInput").value="";searchPages();dialog.showModal();$("searchInput").focus() }
$("openSearch").onclick=openSearch;$("searchInput").oninput=searchPages;
document.addEventListener("keydown",e=>{if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==="k"){e.preventDefault();if(!dialog.open)openSearch()}});

async function api(path,options={}){
 const r=await fetch(path,{...options,headers:{"Content-Type":"application/json","X-Vectora-CSRF":csrf,...(options.headers||{})}});
 const data=await r.json();if(!r.ok)throw new Error(data.error||r.status);return data;
}
function lines(value){return value.split("\\n").map(x=>x.trim()).filter(Boolean)}
function fill(){
 $("personaName").value=config.persona.name;$("personaInstructions").value=config.persona.instructions;
 $("providerBaseUrl").value=config.provider.baseUrl||"";$("providerModel").value=config.provider.model||"";
 $("language").value=config.language;$("repositoriesMode").value=config.repositories.mode;
 $("repositories").value=config.repositories.names.join("\\n");$("rules").value=config.rules;
 $("tokensPerDay").value=config.budgets?.tokensPerDay||"";$("tokensPerDayPerUser").value=config.budgets?.tokensPerDayPerUser||"";
 $("themeSelect").value=config.preferences?.theme||"dark";theme=$("themeSelect").value;applyTheme();
 $("timezone").value=config.preferences?.timezone||"";$("generalLanguage").value=config.language;
 $("operatorName").value=config.user?.operatorName||"";$("approvalUsers").value=(config.user?.approvalUsers||[]).join("\\n");
 $("providerProfiles").value=(config.provider.profiles||[]).map(x=>[x.name,x.protocol,x.provider||"",x.baseUrl||"",x.model].join("|")).join("\\n");
 $("providerFallback").value=(config.provider.fallback||[]).join(", ");
 const media=x=>[x?.baseUrl||"",x?.model||"",x?.protocol||""].join("|");
 $("embeddings").value=media(config.embeddings);$("transcription").value=media(config.transcription);
 $("storageRetention").value=config.storage?.retentionDays||"";
 $("memoryEnabled").checked=config.memory?.enabled!==false;$("memoryRetention").value=config.memory?.retentionDays||"";
 repoDraft=structuredClone(config.repositoryOverrides||{});
 previousNames=new Set(config.repositories.names.map(x=>x.toLowerCase()));
 renderRepoOverrides();
 $("channels").replaceChildren();
 for(const [name,settings] of Object.entries(config.channels)){
  const label=document.createElement("label"),check=document.createElement("input");
  check.type="checkbox";check.checked=settings.enabled;check.dataset.channel=name;
  label.append(check,document.createTextNode(name+" · "+(settings.enabled?labels.connected:labels.disabled)));$("channels").append(label);
  const allowed=document.createElement("label"),area=document.createElement("textarea");
  allowed.textContent=labels.allowed_users+" · "+name;area.rows=3;
  area.dataset.allowed=name;area.value=settings.allowedUsers.join("\\n");allowed.append(area);$("channels").append(allowed);
 }
}
function renderRepoOverrides(){
 const box=$("repoOverrides");box.replaceChildren();
 const names=lines($("repositories").value).map(x=>x.toLowerCase());
 const repos=[...new Set([...names,...Object.keys(repoDraft)])].sort();
 let org="";
 for(const repo of repos){
  const owner=repo.split("/")[0];
  if(owner!==org){org=owner;const h=document.createElement("p");h.className="muted";h.style.padding="12px 16px 0";h.textContent=labels.organization+": "+owner;box.append(h)}
  const override=repoDraft[repo]||{};
  const langLabel=document.createElement("label"),lang=document.createElement("input");
  langLabel.textContent=repo+" · "+labels.repo_language;lang.placeholder=labels.inherit_global+" ("+config.language+")";
  lang.value=override.language||"";lang.dataset.repoLanguage=repo;langLabel.append(lang);box.append(langLabel);
  const rulesLabel=document.createElement("label"),rules=document.createElement("textarea");
  rulesLabel.textContent=repo+" · "+labels.repo_rules;rules.rows=3;rules.value=override.rules||"";
  rules.dataset.repoRules=repo;rulesLabel.append(rules);box.append(rulesLabel);
  const remove=document.createElement("button");remove.type="button";remove.className="menu-item";
  remove.textContent=labels.clear_override;remove.onclick=()=>{delete repoDraft[repo];renderRepoOverrides()};box.append(remove);
  function update(){
   const language=lang.value.trim(),text=rules.value.trim();
   if(language||text)repoDraft[repo]={...(language?{language}:{}),...(text?{rules:text}:{})};
   else delete repoDraft[repo];
  }
  lang.oninput=update;rules.oninput=update;
 }
}
$("repositories").onchange=()=>{
 const names=new Set(lines($("repositories").value).map(x=>x.toLowerCase()));
 for(const old of previousNames)if(!names.has(old))delete repoDraft[old];
 previousNames=names;renderRepoOverrides();
};
function summary(el,rows,empty){
 el.replaceChildren();if(!rows.length){el.textContent=empty;return}
 for(const text of rows){const p=document.createElement("p");p.textContent=text;el.append(p)}
}
async function connect(){
 try{
  const r=await api("/api/session");csrf=r.csrf;
  const s=await api("/api/status");$("version").textContent=s.version;
  $("sessions").textContent=s.sessions;$("queued").textContent=s.queuedReviews;
  $("undelivered").textContent=s.undelivered;$("usage").textContent=s.usage.totalTokens;
  summary($("channelStatus"),s.channels.map(c=>c.channel+" · "+c.sessions+" "+labels.session_unit+" · "+c.pendingApprovals+" "+labels.approval_unit),labels.no_activity);
  summary($("turnStatus"),Object.entries(s.turns).map(([k,v])=>k+" · "+v),labels.no_turns);
  config=await api("/api/config");fill();
  const acct=await loadAccount();loadIntegrations().catch(()=>{});
  if(!acct.connected)navigate("accountPage");
 }catch(e){$("message").textContent=labels.connection_error+": "+e.message}
}
$("settings").onsubmit=async e=>{
 e.preventDefault();if(!config)return;
 try{
  const next=structuredClone(config);
  next.persona={name:$("personaName").value,instructions:$("personaInstructions").value};
  next.provider={...next.provider,baseUrl:$("providerBaseUrl").value||undefined,model:$("providerModel").value||undefined};
  next.language=$("language").value;next.repositories={mode:$("repositoriesMode").value,names:lines($("repositories").value)};
  next.rules=$("rules").value;
 next.language=$("generalLanguage").value||next.language;
 next.preferences={theme:$("themeSelect").value,timezone:$("timezone").value};
 next.user={operatorName:$("operatorName").value,approvalUsers:lines($("approvalUsers").value)};
 next.memory={enabled:$("memoryEnabled").checked,retentionDays:Number($("memoryRetention").value)||undefined};
 next.storage={retentionDays:Number($("storageRetention").value)||undefined};
 next.provider.profiles=lines($("providerProfiles").value).map(line=>{const [name,protocol,provider,baseUrl,model]=line.split("|").map(x=>x.trim());
  return {name,protocol:protocol||"open_ai_compatible",...(provider?{provider}:{}),...(baseUrl?{baseUrl}:{}),model}});
 next.provider.fallback=$("providerFallback").value.split(",").map(x=>x.trim()).filter(Boolean);
 const parseMedia=value=>{const [baseUrl,model,protocol]=value.split("|").map(x=>x.trim());
  return {...(baseUrl?{baseUrl}:{}),...(model?{model}:{}),...(protocol?{protocol}:{})}};
 next.embeddings=parseMedia($("embeddings").value);next.transcription=parseMedia($("transcription").value);
  next.repositoryOverrides=structuredClone(repoDraft);
  next.budgets={tokensPerDay:Number($("tokensPerDay").value)||undefined,tokensPerDayPerUser:Number($("tokensPerDayPerUser").value)||undefined};
  document.querySelectorAll("[data-channel]").forEach(el=>next.channels[el.dataset.channel].enabled=el.checked);
  document.querySelectorAll("[data-allowed]").forEach(el=>next.channels[el.dataset.allowed].allowedUsers=lines(el.value));
  const saved=await api("/api/config",{method:"PUT",body:JSON.stringify(next)});
  config=saved;fill();$("message").textContent=labels.saved;
 }catch(e){$("message").textContent=labels.save_error+": "+e.message}
};

async function loadStorage(){
 const data=await api("/api/storage");const box=$("storageStats");box.replaceChildren();
 const rows=[[labels.database,data.database],[labels.config_file,data.config],[labels.credentials_file,data.credentials]];
 for(const [name,file] of rows){const p=document.createElement("p");p.textContent=name+" · "+file.path+" · "+file.bytes+" B";box.append(p)}
 const schema=document.createElement("p");schema.textContent=labels.schema+" "+data.schemaVersion;box.append(schema);
 for(const table of data.tables){const p=document.createElement("p");p.textContent=table.name+" · "+table.rows+" "+labels.rows;box.append(p)}
}
async function loadMemories(){
 const data=await api("/api/memories?q="+encodeURIComponent($("memorySearch").value));
 const box=$("memoryList");box.replaceChildren();
 if(!data.memories.length){box.textContent=labels.no_memories;return}
 for(const item of data.memories){
  const row=document.createElement("p");row.textContent=(item.channel||"")+" · "+(item.user||"")+" · "+item.text;
  const del=document.createElement("button");del.type="button";del.className="menu-item";del.style.width="auto";
  del.textContent=labels.delete;del.onclick=async()=>{await api("/api/memories",{method:"DELETE",
   body:JSON.stringify({session:item.session,callId:item.callId})});loadMemories()};
  box.append(row,del);
 }
}
$("memorySearch").oninput=()=>loadMemories().catch(()=>{});
$("clearMemories").onclick=async()=>{await api("/api/memories",{method:"DELETE",body:JSON.stringify({all:true})});loadMemories()};
let account=null, integrations=[];
async function loadAccount(){
 account=await api("/api/account");
 const el=$("accountStatus");
 if(account.connected){
  el.textContent=labels.account_connected+(account.email?" · "+account.email:"")+(account.tier?" · "+account.tier:"");
  $("accountLogin").hidden=true;$("accountDisconnect").hidden=false;
 }else{
  el.textContent=labels.not_connected;
  $("accountLogin").hidden=false;$("accountDisconnect").hidden=true;
 }
 return account;
}
$("accountConnect").onclick=async()=>{
 try{
  account=await api("/api/account/login",{method:"POST",body:JSON.stringify({
   email:$("accountEmail").value,password:$("accountPassword").value})});
  $("accountPassword").value="";await loadAccount();navigate("integrationsPage");loadIntegrations();
 }catch(e){$("message").textContent=labels.connection_error+": "+e.message}
};
$("accountSkip").onclick=()=>navigate("overview");
$("accountDisconnect").onclick=async()=>{
 try{await api("/api/account/logout",{method:"POST"});await loadAccount()}
 catch(e){$("message").textContent=labels.connection_error+": "+e.message}
};
function renderIntegrations(){
 const q=$("integrationSearch").value.toLocaleLowerCase().trim();
 const box=$("integrationList");box.replaceChildren();
 for(const item of integrations){
  if(q&&!(item.name+" "+item.id).toLocaleLowerCase().includes(q))continue;
  const card=document.createElement("div");card.className="card";
  const title=document.createElement("h2");title.textContent=item.name+" · "+
   (item.connected?labels.connected_label:labels.not_connected);card.append(title);
  const desc=document.createElement("p");desc.className="muted";desc.textContent=item.description;card.append(desc);
  if(item.kind!=="apikey"){
   const oauth=document.createElement("button");oauth.type="button";oauth.className="action";
   oauth.textContent=item.oauthConfigured?labels.connect_oauth:labels.oauth_unavailable;
   oauth.disabled=!item.oauthConfigured||item.oauthConnected;
   oauth.onclick=async()=>{
    const popup=window.open("","_blank");if(popup)popup.opener=null;
    try{
     const started=await api("/api/integrations/"+item.id+"/oauth/start",{method:"POST"});
     if(popup)popup.location.href=started.authorizationUrl;
     for(let i=0;i<150;i++){
      await new Promise(r=>setTimeout(r,2000));
      const st=await api("/api/integrations/"+item.id+"/oauth/status/"+started.state);
      if(st.status==="connected"){await loadIntegrations();return}
      if(st.status!=="pending")throw new Error(st.status);
     }
    }catch(e){popup?.close();$("message").textContent=labels.connection_error+": "+e.message}
   };
   card.append(oauth);
  }
  const key=document.createElement("input");key.type="password";
  key.placeholder=labels.api_key;key.autocomplete="off";key.style.marginTop="10px";card.append(key);
  const save=document.createElement("button");save.type="button";save.className="menu-item";
  save.style.width="auto";save.textContent=labels.save_key;
  save.onclick=async()=>{
   try{await api("/api/integrations/"+item.id+"/key",{method:"POST",
    body:JSON.stringify({value:key.value})});key.value="";await loadIntegrations()}
   catch(e){$("message").textContent=labels.save_error+": "+e.message}
  };card.append(save);
  if(item.connected){
   const off=document.createElement("button");off.type="button";off.className="menu-item";
   off.style.width="auto";off.textContent=labels.disconnect;
   off.onclick=async()=>{await api("/api/integrations/"+item.id,{method:"DELETE"});loadIntegrations()};
   card.append(off);
  }
  box.append(card);
 }
}
async function loadIntegrations(){
 const data=await api("/api/integrations");integrations=data.integrations;renderIntegrations();
}
$("integrationSearch").oninput=renderIntegrations;
navigate("overview");connect();
</script></body></html>`;
}

export const PANEL_HTML = renderPanel(baseLocale);
