// Browser code is embedded as ASCII so Bun and Node preserve its escapes identically.
export const PANEL_CLIENT = String.raw`
let csrf="", identity="", snapshot=null, revisions={}, page="overview", account=null, integrations=[];
const $=id=>document.getElementById(id);
const units={
 persona:["persona"], models:["provider","embeddings","transcription"], channels:["channels"],
 repositories:["repositories","repositoryOverrides"], policy:["rules","language","budgets"],
 user:["user"]
};
const pageUnit={persona:"persona",provider:"models",providersPage:"models",channelsPage:"channels",
 repositoriesPage:"repositories",policy:"policy"};
const pages=Object.fromEntries(viewDefinitions.map(view=>
 [view.id,[labels[view.title],labels[view.description]]]));
pages.morePage=[labels.more,labels.general_desc];
const drafts={}, busy=new Set();
const clone=x=>structuredClone(x);
const equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const lines=s=>s.split("\n").map(x=>x.trim()).filter(Boolean);
function slot(obj,path){
 let v=obj;
 for(const k of path){if(v===null||typeof v!=="object"||!Object.hasOwn(v,k))return {exists:false};v=v[k]}
 return {exists:true,value:v};
}
function changes(a,b,path){
 if(equal(a,b))return [];
 if(a.exists&&b.exists&&a.value&&b.value&&typeof a.value==="object"&&typeof b.value==="object"&&
 !Array.isArray(a.value)&&!Array.isArray(b.value)){
  return [...new Set([...Object.keys(a.value),...Object.keys(b.value)])].flatMap(k=>
   changes(slot(a.value,[k]),slot(b.value,[k]),[...path,k]));
 }
 return [{path,original:a,proposed:b}];
}
function unitChanges(unit,base,value){
 return units[unit].flatMap(k=>changes(slot(base,[k]),slot(value,[k]),[k]));
}
function draft(unit){
 if(!drafts[unit])drafts[unit]={base:clone(snapshot),value:clone(snapshot),revision:revisions[unit]};
 return drafts[unit];
}
function pending(unit){const d=drafts[unit];return !!d&&unitChanges(unit,d.base,d.value).length>0}
function notice(text){$("message").textContent=text}
function adoptIdentity(next,nextCsrf){
 if(nextCsrf)csrf=nextCsrf;
 if(!next||next===identity)return;
 const had=Object.keys(drafts).some(pending);
 identity=next;
 if(had||snapshot){Object.keys(drafts).forEach(k=>delete drafts[k]);
  document.querySelectorAll('input[type="password"]').forEach(el=>el.value="");
  if(snapshot)fillPage();updateBar()}
}
function updateBar(){
 const unit=pageUnit[page];
 $("saveBar").hidden=!unit||!pending(unit);
 $("pendingLabel").textContent=labels.save;
 $("save").disabled=busy.has(unit);
 window.onbeforeunload=Object.keys(drafts).some(pending)?e=>{e.preventDefault();e.returnValue="";}:null;
}
async function api(path,options={}){
 const r=await fetch(path,{...options,headers:{"Content-Type":"application/json","X-Vectora-CSRF":csrf,...options.headers}});
 const data=await r.json();
 if(!r.ok){const e=new Error(data.error||String(r.status));e.data=data;e.status=r.status;throw e}
 return data;
}
function navigate(next,focus=false){
 if(!pages[next])return;
 page=next;
 document.querySelectorAll("[data-view]").forEach(el=>el.hidden=el.dataset.view!==next);
 $("morePage").hidden=next!=="morePage";
 $("title").textContent=pages[next][0];$("subtitle").textContent=pages[next][1];
 document.querySelectorAll("[data-page]").forEach(el=>{
  if(el.dataset.page===next)el.setAttribute("aria-current","page");else el.removeAttribute("aria-current");
 });
 if(snapshot)fillPage();
 updateBar();
 if(next==="storagePage")loadStorage().catch(e=>notice(e.message));
 if(next==="memoriesPage")loadMemories().catch(e=>notice(e.message));
 document.querySelector("main")?.scrollTo(0,0);
 document.querySelector("aside nav [aria-current=page]")?.scrollIntoView({block:"nearest"});
 if(focus)$("title").focus({preventScroll:true});
}
document.querySelectorAll("aside nav [data-page]").forEach(el=>{
 const title=el.textContent.trim();el.setAttribute("aria-label",title);el.title=title;
});
document.querySelectorAll("[data-page]").forEach(el=>el.onclick=()=>navigate(el.dataset.page,true));
$("mobileSearch").onclick=()=>openSearch();
const menu=$("instanceMenu"),toggle=$("instanceToggle");
function closeMenu(){menu.hidden=true;toggle.setAttribute("aria-expanded","false")}
toggle.onclick=()=>{menu.hidden=!menu.hidden;toggle.setAttribute("aria-expanded",String(!menu.hidden))};
document.addEventListener("click",e=>{if(!menu.contains(e.target)&&!toggle.contains(e.target))closeMenu()});
document.addEventListener("keydown",e=>{if(e.key==="Escape"&&!menu.hidden){closeMenu();toggle.focus()}});
$("preferences").onclick=()=>{closeMenu();navigate("generalPage")};
$("signOut").onclick=async()=>{
 if(Object.keys(drafts).some(pending)&&!confirm(labels.discard_question))return;
 try{await api("/api/logout",{method:"POST"});Object.keys(drafts).forEach(k=>delete drafts[k]);
 document.querySelectorAll('input[type="password"]').forEach(el=>el.value="");csrf="";snapshot=null;closeMenu();$("locked").hidden=false}
 catch(e){notice(e.message)}
};
$("reconnect").onclick=()=>{$("locked").hidden=true;connect()};
const dialog=$("searchDialog");
function searchPages(){
 const q=$("searchInput").value.toLocaleLowerCase();
 $("searchResults").replaceChildren();
 for(const [key,[title]] of Object.entries(pages)){
  if(key==="morePage"||!title.toLocaleLowerCase().includes(q))continue;
  const b=document.createElement("button");b.textContent=title;b.onclick=()=>{dialog.close();navigate(key,true)};$("searchResults").append(b);
 }
 if(q)for(const item of integrations){
  if(!(item.name+" "+item.id).toLocaleLowerCase().includes(q))continue;
  const b=document.createElement("button");b.textContent=item.name;
  b.onclick=()=>{navigate("integrationsPage");$("integrationSearch").value=item.name;renderIntegrations();dialog.close()};
  $("searchResults").append(b);
 }
}
let searchReturn=null;
function openSearch(){searchReturn=document.activeElement;$("searchInput").value="";searchPages();dialog.showModal();$("searchInput").focus()}
dialog.addEventListener("close",()=>{if(searchReturn?.focus)searchReturn.focus()});
function filterSidebar(){
 const query=$("sidebarSearch").value.trim().toLocaleLowerCase();
 const nav=document.querySelector("aside nav");
 let group=null, visible=0;
 for(const el of nav.children){
  if(el.classList.contains("group")){if(group)group.hidden=visible===0;group=el;visible=0;continue}
  el.hidden=!!query&&!el.textContent.toLocaleLowerCase().includes(query);
  if(!el.hidden)visible++;
 }
 if(group)group.hidden=visible===0;
}
$("sidebarSearch").addEventListener("input",filterSidebar);
$("openSearch").onclick=openSearch;$("searchInput").oninput=searchPages;
document.addEventListener("keydown",e=>{if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==="k"&&innerWidth>768){
 e.preventDefault();if(!dialog.open)openSearch();
}});
const groups=[...new Set(viewDefinitions.filter(v=>!v.primary).map(v=>v.mobileGroup))]
 .map(group=>[labels[group],viewDefinitions.filter(v=>!v.primary&&v.mobileGroup===group).map(v=>v.id)]);
function renderMore(){
 const box=$("morePage");box.replaceChildren();
 for(const [name,keys] of groups){
  const card=document.createElement("div");card.className="card";
  const h=document.createElement("h2");h.textContent=name;card.append(h);
  for(const key of keys){const b=document.createElement("button");b.className="menu-item";
   b.textContent=pages[key][0];b.onclick=()=>navigate(key,true);card.append(b)}
  box.append(card);
 }
}
const bindings={
 persona:[["personaName","persona","name"],["personaInstructions","persona","instructions"]],
 provider:[["providerBaseUrl","provider","baseUrl"],["providerModel","provider","model"],
 ...["embeddings","transcription"].flatMap(k=>[[k+"Url",k,"baseUrl"],[k+"Model",k,"model"],[k+"Protocol",k,"protocol"]])],
 providersPage:[["providerFallback","provider","fallback"]],
 repositoriesPage:[["repositoriesMode","repositories","mode"],["repositories","repositories","names"]],
 policy:[["language","language"],["rules","rules"],["tokensPerDay","budgets","tokensPerDay"],
 ["tokensPerDayPerUser","budgets","tokensPerDayPerUser" ]]
};
function getPath(o,keys){return keys.reduce((v,k)=>v?.[k],o)}
function setPath(o,keys,v){
 const parent=keys.slice(0,-1).reduce((x,k)=>x[k],o),key=keys.at(-1);
 if(v===undefined)delete parent[key];else parent[key]=v;
}
const listFields=new Set(["providerFallback","repositories","approvalUsers"]);
const numberFields=new Set(["tokensPerDay","tokensPerDayPerUser"]);
function fillPage(){
 const unit=pageUnit[page], data=unit?(drafts[unit]?.value||snapshot):snapshot;
 if(!data)return;
 for(const [id,...path] of bindings[page]||[]){
  const value=getPath(data,path);
  $(id).value=listFields.has(id)?(value||[]).join("\n"):(value??"");
 }
 if(page==="channelsPage"){
  const box=$("channels");box.replaceChildren();
  for(const [name,settings] of Object.entries(data.channels)){
   const title=document.createElement("label"),check=document.createElement("input");
   check.type="checkbox";check.checked=settings.enabled;check.dataset.channel=name;
   title.append(check,document.createTextNode(name));box.append(title);
   for(const key of ["allowedUsers","allowedThreads"]){
    const label=document.createElement("label"),area=document.createElement("textarea");
    label.textContent=(key==="allowedUsers"?labels.allowed_users:"Threads")+""+String.fromCodePoint(183)+""+name;
    area.dataset.channelField=name;area.dataset.key=key;area.value=settings[key].join("\n");label.append(area);box.append(label);
   }
  }
 }
 if(page==="providersPage")renderProfiles(data.provider.profiles);
 if(page==="repositoriesPage")renderOverrides(data);
 if(page==="generalPage"){$("themeSelect").value=theme;$("locale").value=document.documentElement.lang}
}
function renderProfiles(profiles){
 const list=$("profileList");list.replaceChildren();
 profiles.forEach((profile,index)=>{
  const card=document.createElement("div");card.className="settings-section profile-card";
  card.dataset.profileIndex=String(index);
  const heading=document.createElement("div");heading.className="section-heading";
  const title=document.createElement("h3");title.textContent=profile.name||labels.profile;
  const remove=document.createElement("button");remove.type="button";remove.className="button";
  remove.dataset.variant="outline";remove.textContent=labels.remove_profile;
  remove.onclick=()=>{capture();const d=draft("models");d.value.provider.profiles.splice(index,1);
   renderProfiles(d.value.provider.profiles);updateBar()};
  heading.append(title,remove);card.append(heading);
  for(const [key,label,options] of [
   ["name",labels.name],["protocol",labels.protocol,["open_ai_compatible","native"]],
   ["provider",labels.provider_family,["","anthropic","google","cohere","ollama","openai_responses"]],
   ["baseUrl",labels.provider_url],["model",labels.model]
  ]){
   const field=document.createElement("label");field.textContent=label;
   const input=document.createElement(options?"select":"input");
   input.dataset.profileField=key;
   if(options)for(const value of options){const option=document.createElement("option");option.value=value;option.textContent=value||"—";input.append(option)}
   else{input.type=key==="baseUrl"?"url":"text";input.required=key==="name"||key==="model";
    if(key==="name")input.pattern="[A-Za-z0-9](?:[A-Za-z0-9_]|-){0,63}"}
   if(key==="provider"){
    const protocol=card.querySelector('[data-profile-field="protocol"]');
    input.required=protocol?.value==="native";
    protocol?.addEventListener("change",()=>{input.required=protocol.value==="native"});
   }
   input.value=profile[key]||"";field.append(input);card.append(field);
  }
  list.append(card);
 });
}
$("addProfile").onclick=()=>{
 capture();const d=draft("models");if(d.value.provider.profiles.length>=8)return;
 d.value.provider.profiles.push({name:"",protocol:"open_ai_compatible",model:""});
 renderProfiles(d.value.provider.profiles);updateBar();
 $("profileList").lastElementChild?.querySelector("input")?.focus();
};
let overrides={};
function renderOverrides(data){
 const box=$("repoOverrides");box.replaceChildren();overrides=clone(data.repositoryOverrides);
 const names=[...new Set([...data.repositories.names,...Object.keys(overrides)])];
 for(const name of names){
  const row=document.createElement("div");row.className="settings-section";const h=document.createElement("h2");h.textContent=name;row.append(h);
  for(const key of ["language","rules"]){
   const label=document.createElement("label"),field=document.createElement(key==="rules"?"textarea":"input");
   label.textContent=key==="language"?labels.repo_language:labels.repo_rules;
   field.value=overrides[name]?.[key]||"";field.oninput=()=>{
    overrides[name]??={};if(field.value)overrides[name][key]=field.value;else delete overrides[name][key];
    if(!Object.keys(overrides[name]).length)delete overrides[name];capture();
   };label.append(field);row.append(label);
  }box.append(row);
 }
}
function capture(){
 const unit=pageUnit[page];if(!unit||!snapshot)return;
 const d=draft(unit);
 for(const [id,...path] of bindings[page]||[]){
  const raw=$(id).value;
  const v=listFields.has(id)?lines(raw):numberFields.has(id)?(raw?Number(raw):undefined):(raw||undefined);
  setPath(d.value,path,v);
 }
 if(page==="providersPage"){
  d.value.provider.profiles=[...document.querySelectorAll("[data-profile-index]")].map(card=>{
   const result={};
   card.querySelectorAll("[data-profile-field]").forEach(el=>{if(el.value)result[el.dataset.profileField]=el.value});
   return result;
  });
 }
 if(page==="channelsPage"){
  document.querySelectorAll("[data-channel]").forEach(el=>d.value.channels[el.dataset.channel].enabled=el.checked);
  document.querySelectorAll("[data-channel-field]").forEach(el=>d.value.channels[el.dataset.channelField][el.dataset.key]=lines(el.value));
 }
 if(page==="repositoriesPage")d.value.repositoryOverrides=clone(overrides);
 updateBar();
}
$("settings").addEventListener("input",capture);
$("repositories").addEventListener("change",()=>{capture();if(page==="repositoriesPage")renderOverrides(draft("repositories").value)});
$("settings").onsubmit=e=>e.preventDefault();
$("save").onclick=async()=>{
 const unit=pageUnit[page];if(!unit||busy.has(unit))return;
 const view=document.querySelector('[data-view="'+page+'"]');
 for(const field of view?.querySelectorAll("input,textarea,select")||[])if(!field.reportValidity())return;
 capture();const d=draft(unit), sent=clone(d.value), patch=unitChanges(unit,d.base,sent);
 if(!patch.length)return;
 busy.add(unit);updateBar();
 try{
  const res=await api("/api/config",{method:"PATCH",body:JSON.stringify({unit,revision:d.revision,changes:patch})});
  snapshot=res.config;revisions=res.revisions;
  const later=unitChanges(unit,sent,d.value);
  d.base=clone(snapshot);d.value=clone(snapshot);d.revision=revisions[unit];
  for(const change of later){const parent=getPath(d.value,change.path.slice(0,-1));if(!parent)continue;
   const k=change.path.at(-1);if(change.proposed.exists)parent[k]=change.proposed.value;else delete parent[k]}
  if(pageUnit[page]===unit)fillPage();notice(labels.saved);
 }catch(e){
  if(e.status===409&&e.data?.config){
   const remote=e.data.config, conflicts=e.data.conflicts;
   let chosen=clone(d.value);
   for(const path of conflicts){
    const local=slot(chosen,path),other=slot(remote,path);
    if(!confirm(path.join(".")+"\n"+JSON.stringify(local)+"\n"+JSON.stringify(other)+"\n"+labels.conflict_question)){
     const parent=getPath(chosen,path.slice(0,-1));if(parent){if(other.exists)parent[path.at(-1)]=other.value;else delete parent[path.at(-1)]}
    }
   }
   const edits=unitChanges(unit,d.base,chosen);d.base=clone(remote);d.value=clone(remote);d.revision=e.data.revisions[unit];
   for(const c of edits){const p=getPath(d.value,c.path.slice(0,-1));if(p){if(c.proposed.exists)p[c.path.at(-1)]=c.proposed.value;else delete p[c.path.at(-1)]}}
   snapshot=remote;revisions=e.data.revisions;if(pageUnit[page]===unit)fillPage();
  }
  notice(labels.save_error+": "+e.message);
 }finally{busy.delete(unit);updateBar()}
};
$("discard").onclick=()=>{
 const unit=pageUnit[page];if(!unit||busy.has(unit)||!confirm(labels.discard_question))return;
 delete drafts[unit];fillPage();updateBar();
};
const media=matchMedia("(prefers-color-scheme: light)");
let theme="system";try{theme=localStorage.getItem("vectora-panel-theme")||"system"}catch{}
function applyTheme(){
 if(!["system","light","dark"].includes(theme))theme="system";
 document.documentElement.dataset.theme=theme==="system"?(media.matches?"light":"dark"):theme;
 $("themeSelect").value=theme;
 document.querySelectorAll("[data-theme-choice]").forEach(el=>el.setAttribute("aria-pressed",String(el.dataset.themeChoice===theme)));
}
function setTheme(value){theme=value;try{localStorage.setItem("vectora-panel-theme",theme)}catch{}applyTheme()}
document.querySelectorAll("[data-theme-choice]").forEach(el=>el.onclick=()=>setTheme(el.dataset.themeChoice));
$("themeSelect").onchange=()=>setTheme($("themeSelect").value);
media.addEventListener("change",applyTheme);
window.addEventListener("storage",e=>{if(e.key==="vectora-panel-theme"){theme=e.newValue||"system";applyTheme()}
 if(e.key==="vectora-panel-locale"&&e.newValue&&e.newValue!==document.documentElement.lang)changeLocale(e.newValue,false)});
async function changeLocale(locale,persist=true){
 if(!["pt","en","es"].includes(locale))return;
 try{
  const res=await fetch("/?lang="+locale),html=await res.text(),doc=new DOMParser().parseFromString(html,"text/html");
  const script=doc.querySelector("script:not([data-theme-init])")?.textContent||"";
  const line=script.split("\n").find(x=>x.startsWith("let labels="));
  const next=JSON.parse(line.slice(11,-1));
  const replacements=new Map(Object.keys(labels).filter(k=>labels[k]!==next[k]).map(k=>[labels[k],next[k]]));
  const walker=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT);
  while(walker.nextNode()){const node=walker.currentNode;if(node.parentElement?.tagName!=="SCRIPT"){
   const text=node.textContent,trim=text.trim();if(replacements.has(trim))node.textContent=text.replace(trim,replacements.get(trim));
  }}
  document.querySelectorAll("[title],[placeholder],[aria-label]").forEach(el=>{
   for(const attr of ["title","placeholder","aria-label"]){const v=el.getAttribute(attr);if(replacements.has(v))el.setAttribute(attr,replacements.get(v))}
  });
  labels=next;document.documentElement.lang=locale;$("locale").value=locale;
  if(persist)try{localStorage.setItem("vectora-panel-locale",locale)}catch{}
  renderMore();filterSidebar();navigate(page);
 }catch(e){notice(e.message)}
}
$("locale").onchange=()=>changeLocale($("locale").value);
function renderHealth(health){
 if(!health)return;
 const box=$("healthStatus");box.replaceChildren();
 const names={initializing:labels.initializing,connected:labels.connected_state,reconnecting:labels.reconnecting,
  disconnected:labels.disconnected,unknown:labels.unknown,running:labels.running,unavailable:labels.disconnected};
 const date=n=>n?new Date(n).toLocaleString(document.documentElement.lang):labels.unknown;
 const row=(title,state,detail,tone)=>{
  const line=document.createElement("div");line.className="settings-row health-row";
  const name=document.createElement("span");name.textContent=title;line.append(name);
  const badge=document.createElement("span");badge.className="settings-status";badge.dataset.tone=tone;
  badge.textContent=state;line.append(badge);
  const meta=document.createElement("small");meta.className="health-meta";meta.textContent=detail;line.append(meta);box.append(line);
 };
 for(const c of health.channels){
  const state=names[c.connection]||labels.unknown;
  row(c.channel,state,labels.process+": "+(names[c.process]||labels.unknown)+String.fromCodePoint(183)+date(c.measuredAt),
    c.connection==="connected"?"success":c.connection==="reconnecting"?"warning":"neutral");
 }
 row(labels.deliveries,String(health.queue.size),labels.queue_age+": "+(health.queue.size===0?labels.no_items:health.queue.ageMs==null?labels.unknown:Math.round(health.queue.ageMs/1000)+"s"),"neutral");
 row(labels.engine_health,names[health.engine.state]||labels.unknown,labels.last_read+": "+date(health.measuredAt),
  health.engine.state==="running"?"success":"neutral");
 row(labels.last_turn,date(health.lastCompletedTurnStartedAt),"","neutral");
}
async function refreshHealth(){try{const session=await api("/api/session");adoptIdentity(session.identity,session.csrf);
  const s=await api("/api/status");renderHealth(s.health)}catch{
  $("healthStatus").textContent=labels.unknown;
}}
setInterval(()=>{if(csrf)refreshHealth()},10000);
async function connect(){
 try{
  const session=await api("/api/session");adoptIdentity(session.identity,session.csrf);
  const data=await api("/api/config");snapshot=data.config;revisions=data.revisions;
  const s=await api("/api/status");renderHealth(s.health);$("version").textContent=s.version;
  $("sessions").textContent=s.sessions;$("queued").textContent=s.queuedReviews;
  $("undelivered").textContent=s.undelivered;$("usage").textContent=s.usage.totalTokens;
  summary($("channelStatus"),s.channels.map(c=>c.channel+""+String.fromCodePoint(183)+""+c.sessions),labels.no_activity);
  summary($("turnStatus"),Object.entries(s.turns).map(([k,v])=>k+""+String.fromCodePoint(183)+""+v),labels.no_turns);
  await loadAccount();loadIntegrations().catch(()=>{});
  navigate("overview");
 }catch(e){notice(labels.connection_error+": "+e.message)}
}
function summary(el,rows,empty){el.replaceChildren();if(!rows.length){el.textContent=empty;return}
 for(const text of rows){const p=document.createElement("p");p.textContent=text;el.append(p)}}
async function loadStorage(){
 const data=await api("/api/storage"),box=$("storageStats");
 summary(box,[[labels.database,data.database],[labels.config_file,data.config],[labels.credentials_file,data.credentials]]
 .map(([name,file])=>name+""+String.fromCodePoint(183)+""+file.path+""+String.fromCodePoint(183)+""+file.bytes+" B"),"");
}
async function loadMemories(){
 const data=await api("/api/memories?q="+encodeURIComponent($("memorySearch").value)),box=$("memoryList");
 box.replaceChildren();if(!data.memories.length){box.textContent=labels.no_memories;return}
 for(const item of data.memories){
  const row=document.createElement("div");row.className="memory-row settings-row";
  const p=document.createElement("p");p.textContent=(item.channel||"")+String.fromCodePoint(183)+item.text;
  const b=document.createElement("button");b.className="button";b.dataset.variant="destructive";b.textContent=labels.delete;b.onclick=async()=>{
   if(confirm(labels.delete))try{await api("/api/memories",{method:"DELETE",body:JSON.stringify({session:item.session,callId:item.callId})});await loadMemories()}catch(e){notice(e.message)}
  };row.append(p,b);box.append(row);
 }
}
$("memorySearch").oninput=()=>loadMemories().catch(e=>notice(e.message));
$("clearMemories").onclick=async()=>{if(confirm(labels.clear_memories))try{
 await api("/api/memories",{method:"DELETE",body:JSON.stringify({all:true})});await loadMemories()
}catch(e){notice(e.message)}};

async function loadAccount(){
 account=await api("/api/account");
 const el=$("accountStatus");
 if(account.connected){
  el.textContent=labels.account_connected+(account.email?""+String.fromCodePoint(183)+""+account.email:"")+(account.tier?""+String.fromCodePoint(183)+""+account.tier:"");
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
  adoptIdentity(account.identity,account.csrf);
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
  const card=document.createElement("details");card.className="card integration-card";
  const title=document.createElement("summary");title.className="settings-row";
  const identity=document.createElement("span");identity.className="integration-identity";
  const icon=document.createElement("span");icon.className="provider-mark";icon.setAttribute("aria-hidden","true");
  if(Object.hasOwn(providerIcons,item.id))icon.innerHTML=providerIcons[item.id];
  else icon.textContent=item.name.slice(0,1).toUpperCase();
  const name=document.createElement("strong");name.textContent=item.name;identity.append(icon,name);title.append(identity);
  const status=document.createElement("span");status.className="settings-status";
  status.dataset.tone=item.credentialExpired?"warning":"neutral";
  status.textContent=item.credentialExpired?labels.expired_credential:item.connected?labels.configured_credential:labels.not_connected;
  title.append(status);card.append(title);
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
   off.className="button";off.dataset.variant="destructive";
   off.onclick=async()=>{if(!confirm(labels.disconnect))return;
    try{await api("/api/integrations/"+item.id,{method:"DELETE"});await loadIntegrations()}
    catch(e){notice(labels.connection_error+": "+e.message)}};
   card.append(off);
  }
  box.append(card);
 }
}
async function loadIntegrations(){
 const data=await api("/api/integrations");integrations=data.integrations;renderIntegrations();
}
$("integrationSearch").oninput=renderIntegrations;

renderMore();applyTheme();navigate("overview");
let initialLocale=null;try{initialLocale=localStorage.getItem("vectora-panel-locale")}catch{}
if(initialLocale&&initialLocale!==document.documentElement.lang)changeLocale(initialLocale,false);
connect();
`;
