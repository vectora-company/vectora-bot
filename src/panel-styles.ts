/** Shared Vectora design tokens and panel primitives. */
export const PANEL_STYLES = String.raw`
/* Vectora desktop: frontend/src/styles.css, default dark and light themes. */
:root{
 color-scheme:dark;
 --background:#1f1f1f;--sidebar:#181818;--card:#1a1a1a;
 --foreground:#d4d4d4;--muted-foreground:#9e9e9e;--border:#2a2a2a;
 --muted:#262626;--input:#2a2a2a;--primary:#d4d4d4;--primary-foreground:#1a1a1a;
 --accent:#2a2a2a;--accent-foreground:#d4d4d4;--ring:#d4d4d4;
 --success:#3fb950;--warning:#d29922;--info:#58a6ff;--destructive:#f97583;
 --scrollbar-thumb:color-mix(in srgb,var(--foreground) 65%,var(--background));
 --shadow-menu:0 8px 24px #0004;--shadow-dialog:0 16px 50px #0008;--backdrop:#0008;
 --radius:8px;--space-card:16px;--space-stack:24px;
 --font-ui:Inter,ui-sans-serif,system-ui,sans-serif;
 --font-mono:"JetBrains Mono",ui-monospace,monospace;
 --bg:var(--background);--side:var(--sidebar);--panel:var(--background);
 --surface:var(--card);--line:var(--border);--text:var(--foreground);
 --hover:var(--accent);
}
*{box-sizing:border-box}
body{margin:0;background:var(--side);color:var(--text);font:14px/1.45 var(--font-ui)}
button,input,textarea,select{font:inherit}
button{cursor:pointer}
.shell{display:grid;grid-template-columns:224px minmax(0,1fr);height:100dvh;min-height:0;overflow:hidden}
aside{padding:0;border-right:1px solid var(--border);display:flex;flex-direction:column;gap:0;min-height:0;overflow:visible;background:var(--sidebar)}
.brand{display:flex;align-items:center;gap:9px;padding:12px;font-weight:600;font-size:15px}
.brand img{width:29px;height:29px;object-fit:contain}
.search{display:flex;align-items:center;gap:6px;width:calc(100% - 24px);margin:0 12px 12px;min-height:32px;padding:0 8px;color:var(--muted-foreground);background:var(--background);border:1px solid var(--border);border-radius:6px;text-align:left;font-size:12px}
.search button{display:inline-flex;align-items:center;padding:0;border:0;background:transparent;color:inherit}
.search input{border:0;background:transparent;min-height:30px;padding:0;font-size:12px;outline:none}
.search:focus-within{border-color:var(--ring)}
.search kbd{margin-left:auto;white-space:nowrap;font:10px system-ui;color:var(--muted-foreground)}
aside nav{flex:1;min-height:0;overflow-y:auto;overflow-x:hidden;scrollbar-gutter:stable}
aside nav button{flex-shrink:0}
.group{font-size:10px;color:var(--muted-foreground);padding:12px 10px 4px;font-weight:500;text-transform:uppercase;letter-spacing:.04em}
nav button,.tab{display:flex;align-items:center;gap:10px;text-align:left;border:0;background:transparent;color:var(--text);border-radius:7px;padding:8px 10px;font:inherit}
aside nav button{display:flex;align-items:center;gap:8px;border:0;border-radius:0;background:transparent}
aside nav button:hover{background:var(--muted);color:var(--foreground)}
aside nav button[aria-current="page"]{background:var(--muted);color:var(--foreground);font-weight:500}
nav svg,.search svg,.tab svg{width:17px;height:17px;flex:none;stroke:currentColor;fill:none;stroke-width:1.7;stroke-linecap:round;stroke-linejoin:round}
.sidefoot{position:relative;margin-top:auto;border-top:1px solid var(--line);padding:13px 8px;display:flex;align-items:center;gap:10px}
.avatar{width:31px;height:31px;border-radius:50%;display:grid;place-items:center;background:var(--muted);color:var(--foreground);font-size:12px;font-weight:600}
.instance-toggle{display:flex;align-items:center;gap:10px;width:100%;text-align:left;background:transparent;border:0;color:var(--text);padding:5px;border-radius:8px}
.instance-toggle:hover,.menu-item:hover{background:var(--hover)}
.chevron{margin-left:auto;color:var(--muted-foreground)}
.instance-menu{position:absolute;bottom:64px;left:0;width:240px;padding:8px;background:var(--surface);border:1px solid var(--line);border-radius:var(--radius);box-shadow:var(--shadow-menu);z-index:5}
.menu-heading{padding:8px;display:flex;align-items:center;gap:10px}
.menu-divider{border:0;border-top:1px solid var(--line);margin:6px 0}
.theme-row{display:flex;align-items:center;justify-content:space-between;padding:8px;gap:5px}
.theme-options{display:flex;background:var(--side);border:1px solid var(--line);border-radius:7px;padding:2px}
.theme-options button{border:0;background:transparent;color:var(--muted-foreground);border-radius:5px;padding:4px 8px}
.theme-options button[aria-pressed="true"]{background:var(--hover);color:var(--text)}
.menu-item{display:flex;align-items:center;gap:9px;width:100%;border:0;background:transparent;color:var(--text);text-decoration:none;text-align:left;padding:8px;border-radius:7px}
:root[data-theme="light"]{
 color-scheme:light;
 --background:#ffffff;--sidebar:#f3f3f3;--card:#f6f6f6;
 --foreground:#2b2b2b;--muted-foreground:#595959;--border:#d8d8d8;
 --muted:#f0f0f0;--input:#d8d8d8;--primary:#2b2b2b;--primary-foreground:#ffffff;
 --accent:#eeeeee;--accent-foreground:#2b2b2b;--ring:#2b2b2b;
 --success:#1a7f37;--warning:#9a6700;--info:#0969da;--destructive:#d32f2f;
}
:root[data-theme="light"] input,:root[data-theme="light"] textarea,:root[data-theme="light"] select{background:var(--background)}
.sidefoot small{display:block;color:var(--muted-foreground);font-size:12px}
.workspace{margin:12px 12px 12px 0;min-width:0;min-height:0;display:flex;flex-direction:column;border:1px solid var(--line);border-radius:var(--radius);background:var(--panel);overflow:hidden}
.tabs{display:flex;align-items:center;gap:8px;padding:0 16px;border-bottom:1px solid var(--line);min-height:54px}
.tab{position:relative;border-radius:0;color:var(--muted-foreground);height:53px;padding:0 10px}
.tab[aria-selected="true"]{color:var(--text)}
.tab[aria-selected="true"]:after{position:absolute;content:"";height:2px;background:var(--ring);bottom:0;left:0;right:0}
main{max-width:none;padding:48px 24px 24px}
header{margin-bottom:24px}
h1{font-size:14px;line-height:1.4;margin:0 0 4px;font-weight:500}
header p{font-size:12px;line-height:20px}
h2{font-size:15px;margin:0 0 10px;font-weight:600}
p{margin:0 0 8px}.muted,header p{color:var(--muted-foreground)}
.card{background:var(--surface);border:1px solid var(--line);border-radius:var(--radius);padding:16px;margin:0 0 16px}
label{display:block;color:var(--text);font-weight:500}
input,textarea,select{min-width:0;width:100%;padding:6px 8px;border:1px solid var(--input);border-radius:6px;background:var(--background);color:var(--text);font-size:14px}
input:not([type=checkbox]),select{min-height:32px}
textarea{padding:8px}
textarea{resize:vertical}
input[type=checkbox]{width:16px;height:16px;accent-color:var(--primary)}
button:focus-visible,input:focus-visible,textarea:focus-visible,select:focus-visible{outline:2px solid var(--ring);outline-offset:2px}
input:focus-visible,textarea:focus-visible,select:focus-visible{outline:none;border-color:var(--ring);box-shadow:0 0 0 3px color-mix(in srgb,var(--ring) 50%,transparent)}
select{appearance:none;padding-right:28px;background-image:linear-gradient(45deg,transparent 50%,var(--muted-foreground) 50%),linear-gradient(135deg,var(--muted-foreground) 50%,transparent 50%);background-position:calc(100% - 13px) 50%,calc(100% - 9px) 50%;background-size:4px 4px;background-repeat:no-repeat}
.action{background:var(--primary);color:var(--primary-foreground);border:1px solid transparent;border-radius:6px;min-height:32px;padding:4px 12px;font-size:14px;font-weight:500}
.metrics{display:grid;grid-template-columns:repeat(auto-fit,minmax(135px,1fr));gap:10px;margin-bottom:16px}
.metric{background:var(--surface);border:1px solid var(--line);border-radius:var(--radius);padding:15px}
.metric span{display:block;color:var(--muted-foreground);font-size:12px}.metric strong{display:block;font-size:24px;font-weight:600;margin-top:6px}
[hidden]{display:none!important}
#message{color:var(--muted-foreground);min-height:1.5em;margin-top:12px}
.lock-screen{position:fixed;inset:0;z-index:10;background:var(--panel);display:grid;place-items:center}
dialog{background:var(--side);color:var(--text);border:1px solid var(--line);border-radius:var(--radius);width:min(420px,92vw);padding:14px;box-shadow:var(--shadow-dialog)}
dialog::backdrop{background:var(--backdrop)}
#searchResults{display:grid;gap:3px;margin-top:8px}
#searchResults button{background:transparent;border:0;color:var(--text);text-align:left;padding:8px;border-radius:6px}
#searchResults button:hover,#searchResults button:focus{background:var(--hover)}
.sr-only{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
.mobile-top,.bottom-nav,.save-bar,#morePage{display:none}
#morePage:not([hidden]){display:block}
html,body{height:100%;overflow:hidden}
aside>.brand,aside>.search,.sidefoot{flex-shrink:0}
main{overflow-wrap:anywhere;min-height:0;flex:1;overflow-y:auto;scrollbar-gutter:stable}
*{scrollbar-width:thin;scrollbar-color:var(--scrollbar-thumb) transparent}
*::-webkit-scrollbar{width:6px;height:6px}
*::-webkit-scrollbar-thumb{background:var(--scrollbar-thumb);border-radius:var(--radius)}
*::-webkit-scrollbar-thumb:hover{background:var(--foreground)}
.save-bar:not([hidden]){display:flex;align-items:center;gap:8px;background:var(--surface);border:1px solid var(--line);padding:10px;position:fixed;bottom:12px;right:16px;z-index:6;border-radius:10px}
.save-bar button,.mobile-top button{min-height:44px;min-width:44px}
#pendingLabel{flex:1}
@media(min-width:769px) and (max-width:1023px){
 .shell{grid-template-columns:70px minmax(0,1fr)}
 aside{padding:0 4px}.brand{font-size:0}.brand img{width:30px}
 aside .group,aside .search kbd,aside .search input,aside .sidefoot small,aside .chevron{display:none}
 aside nav button,aside .search{font-size:0;justify-content:center;min-height:44px}
 aside .search button{min-width:44px;min-height:44px;justify-content:center}
 aside nav button svg,aside .search svg{width:20px;height:20px}
 aside nav button>span:last-child{display:none} aside nav [data-nav-group]>p{display:none}
 .sidefoot{padding:4px}.instance-menu{left:0}aside nav .nav-icon{font-size:20px}
}
@media(max-width:768px){
 .shell{display:block;height:100dvh;min-height:0}
 .shell>aside{display:none}
 .mobile-top{display:flex;flex-shrink:0;position:relative;top:0;z-index:5;align-items:center;gap:8px;background:var(--side);padding:env(safe-area-inset-top) 12px 0;border-bottom:1px solid var(--line)}
 .mobile-brand{flex:1;font-weight:600}.mobile-top button,.bottom-nav button,.save-bar button{background:var(--surface);color:var(--text);border:1px solid var(--line);border-radius:8px}
 .workspace{margin:0;border:0;border-radius:0;height:100%;min-height:0}
 main{padding:16px 12px calc(90px + env(safe-area-inset-bottom))}
 .bottom-nav{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));position:fixed;bottom:0;left:0;right:0;z-index:7;background:var(--side);border-top:1px solid var(--line);padding:4px 4px env(safe-area-inset-bottom)}
 .bottom-nav button{display:flex;flex-direction:column;align-items:center;justify-content:center;min-height:52px;border:0;background:transparent;font-size:17px}
 .bottom-nav span{font-size:11px;overflow-wrap:anywhere}
 .bottom-nav button[aria-current="page"]{color:var(--foreground);box-shadow:none}
 .save-bar:not([hidden]){bottom:calc(64px + env(safe-area-inset-bottom));left:8px;right:8px}
 body:has(.save-bar:not([hidden])) main{padding-bottom:170px}
 .metrics{grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}
 .metric{padding:10px}.metric strong{font-size:19px}
 input,textarea,select{min-height:44px;font-size:16px}
 html{scroll-padding-top:68px;scroll-padding-bottom:160px}
 .tabs,.search kbd{display:none}
}
@media(prefers-reduced-motion:reduce){*{scroll-behavior:auto!important;animation:none!important}}

/* Settings primitives shared by all panel views. */
.settings-stack{display:flex;flex-direction:column;gap:var(--space-stack)}
.settings-section,.card{border:1px solid var(--border);border-radius:var(--radius);padding:var(--space-card)}
.settings-section:not([data-slot="settings-section"]){background:transparent;display:flex;flex-direction:column;gap:12px}
[data-view="overview"]>.settings-section{margin-top:var(--space-stack)}
#settings{display:flex;flex-direction:column;gap:var(--space-stack)}
.settings-section h2{margin:0;line-height:1.4}
.settings-section p{margin:0;font-size:12px;line-height:20px}
.settings-section>label,#accountLogin label,#repoOverrides label,#channels label:not(:has(input[type=checkbox])){display:grid;gap:4px;font-size:12px;font-weight:500}
#channels,#repoOverrides{display:flex;flex-direction:column;gap:12px}
#channels label:has(input[type=checkbox]){display:flex;align-items:center;gap:8px;border:1px solid var(--border);border-radius:var(--radius);background:var(--card);padding:8px 12px;font-size:14px}
#repoOverrides .settings-section{gap:12px}
.settings-section .button{align-self:flex-start}
.settings-section h2,.card h2{font-size:14px;font-weight:500}
.settings-field{display:grid;gap:4px;font-size:12px;font-weight:500;color:var(--foreground)}
.section-heading{display:flex;align-items:flex-start;justify-content:space-between;flex-wrap:wrap;gap:8px 12px}
.section-heading>div{min-width:0}
.section-heading h3{font-size:14px;font-weight:500;margin:0}
.profile-card{background:var(--card)}
.settings-stack{min-width:0}
.settings-section input,.settings-section textarea,.settings-section select{max-width:100%}
.settings-row{display:flex;align-items:center;justify-content:space-between;gap:12px}
.health-row{flex-wrap:wrap;padding:8px 0;border-bottom:1px solid var(--border)}
.health-meta{flex-basis:100%;color:var(--muted-foreground);font-size:12px}
.health-meta:empty{display:none}
#integrationList{display:flex;flex-direction:column;gap:8px}
.integration-card{margin:0;background:var(--card);padding:12px}
.integration-identity{display:flex;align-items:center;gap:8px;min-width:0}
.integration-identity strong{font-size:14px;font-weight:500}
.provider-mark{display:inline-flex;align-items:center;justify-content:center;width:16px;height:16px;flex:none;color:var(--muted-foreground);font-size:12px}
.provider-mark svg{width:16px;height:16px}
.integration-card summary{cursor:pointer;list-style:none;flex-wrap:wrap}
.integration-card summary::-webkit-details-marker{display:none}
.integration-card summary:focus-visible{outline:2px solid var(--ring);outline-offset:2px}
.integration-card[open] summary{margin-bottom:12px}
.integration-card>input,.integration-card>button{margin-top:8px}
.memory-row{border-bottom:1px solid var(--border);padding:8px 0;align-items:flex-start}
.memory-row p{min-width:0;white-space:pre-wrap;overflow-wrap:anywhere}
#memoryList{color:var(--muted-foreground);font-size:12px}
#clearMemories{align-self:flex-start}
[data-view="accountPage"] .settings-section{max-width:480px}
#accountLogin label{display:grid;gap:4px;margin:12px 0;font-size:12px}
#accountLogin p{display:flex;flex-wrap:wrap;gap:8px}
#accountLogin .menu-item{border:1px solid var(--input)}
#accountStatus{font-size:12px}
@media(max-width:768px){.settings-section input:not([type=checkbox]),.settings-section select{min-height:44px}}

aside svg,.mobile-top svg,.bottom-nav svg,.menu-item svg{width:16px;height:16px;flex:none}
.menu-item{gap:8px}
.theme-options button{display:inline-flex;align-items:center}
.chevron{display:inline-flex}
.settings-status{display:inline-flex;align-items:center;gap:4px;border:1px solid var(--border);background:var(--muted);color:var(--muted-foreground);border-radius:4px;padding:2px 6px;font-size:10px;font-weight:500;letter-spacing:.04em;text-transform:uppercase}
.settings-status[data-tone="success"]{color:var(--success);border-color:color-mix(in srgb,var(--success) 30%,transparent);background:color-mix(in srgb,var(--success) 10%,transparent)}
.settings-status[data-tone="warning"]{color:var(--warning);border-color:color-mix(in srgb,var(--warning) 30%,transparent);background:color-mix(in srgb,var(--warning) 10%,transparent)}
.settings-status[data-tone="info"]{color:var(--info);border-color:color-mix(in srgb,var(--info) 30%,transparent);background:color-mix(in srgb,var(--info) 10%,transparent)}
.settings-status[data-tone="danger"]{color:var(--destructive);border-color:color-mix(in srgb,var(--destructive) 30%,transparent);background:color-mix(in srgb,var(--destructive) 10%,transparent)}
.action:hover:not(:disabled){opacity:.9}
.button{display:inline-flex;align-items:center;justify-content:center;gap:8px;min-height:32px;padding:4px 12px;border:1px solid transparent;border-radius:var(--radius);font-size:14px;font-weight:500}
.button[data-variant="outline"]{background:var(--background);border-color:var(--input);color:var(--foreground)}
.button[data-variant="ghost"]{background:transparent;color:var(--foreground)}
.button[data-variant="secondary"]{background:var(--muted);color:var(--foreground)}
.button[data-variant="destructive"]{background:var(--destructive);color:var(--primary-foreground)}
.button:hover:not(:disabled){filter:brightness(.92)}
button:disabled{cursor:not-allowed;opacity:.5}
input[aria-invalid="true"],textarea[aria-invalid="true"]{border-color:var(--destructive)}
`;
