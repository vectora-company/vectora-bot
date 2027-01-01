// Browser code is embedded as ASCII so Bun and Node preserve its escapes identically.
export const PANEL_CLIENT = String.raw`
let csrf="", identity="", snapshot=null, revisions={}, page="triage", account=null, integrations=[];
const $=id=>document.getElementById(id);
const units={
 persona:["persona"], models:["provider","embeddings","transcription","decision"], channels:["channels"],
 repositories:["repositories","repositoryOverrides"], policy:["rules","language","budgets"],
 user:["user"]
};
const pageUnit={persona:"persona",providersPage:"models",modelsPage:"models",decisionModelsPage:"models",channelsPage:"channels",
 repositoriesPage:"repositories",policy:"policy",userPage:"user"};
let providerKeys={presets:{},profiles:{},decision:false};
let pullRequests=[], botLogin=null, unavailableRepositories=[], triageMessage="", triageView="action", selectedPullRequest=null;
const pageScrollPositions={};
const detectedModels={};
const presetIds=["llamacpp","ollama","dmr","huggingface","openrouter","ninerouter"];
function buildPages(){
 return Object.assign(Object.fromEntries(viewDefinitions.map(view=>
  [view.id,[labels[view.title],labels[view.description]]])),
  {morePage:[labels.more,labels.general_desc]});
}
let pages=buildPages();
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
 if(page!==next){pageScrollPositions[page]=document.querySelector("main")?.scrollTop||0}
 page=next;
 $("workspaceTabs").hidden=!(["triage","prAutomations"].includes(next));
 document.querySelectorAll("[data-view]").forEach(el=>el.hidden=el.dataset.view!==next);
 $("morePage").hidden=next!=="morePage";
 $("title").textContent=pages[next][0];$("subtitle").textContent=pages[next][1];
 document.querySelectorAll("[data-page]").forEach(el=>{
  if(el.dataset.page===next)el.setAttribute("aria-current","page");else el.removeAttribute("aria-current");
 });
 document.querySelectorAll(".workspace-tab").forEach(el=>el.setAttribute("aria-selected",String(el.dataset.page===next)));
 if(snapshot)fillPage();
 updateBar();
 if(next==="generalPage")loadStorage().catch(e=>notice(e.message));
 if(next==="prAutomations")renderAutomations();
 if(document.querySelector("main"))document.querySelector("main").scrollTop=pageScrollPositions[next]||0;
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
 try{await api("/api/account/logout",{method:"POST"});
 Object.keys(drafts).forEach(k=>delete drafts[k]);
 document.querySelectorAll('input[type="password"]').forEach(el=>el.value="");
 snapshot=null;closeMenu();await loadAccount();await loadOAuthProviders();
 if(!account.connected){$("wizard").hidden=false;$("wizardEmail").focus()}
 else notice(labels.account_connected)}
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
 for(const group of nav.querySelectorAll("[data-nav-group]")){
  let visible=0;
  for(const el of group.querySelectorAll("[data-page]")){
   el.hidden=!!query&&!el.textContent.toLocaleLowerCase().includes(query);
   if(!el.hidden)visible++;
  }
  group.hidden=visible===0;
 }
}
$("sidebarSearch").addEventListener("input",filterSidebar);
$("openSearch").onclick=openSearch;$("searchInput").oninput=searchPages;
document.addEventListener("keydown",e=>{if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==="k"&&innerWidth>768){
 e.preventDefault();if(!dialog.open)openSearch();
}});
function renderMore(){
 const box=$("morePage");box.replaceChildren();
 const sidebarViews=viewDefinitions.filter(v=>v.surface==="sidebar"&&!v.primary);
 const groups=[...new Set(sidebarViews.map(v=>v.mobileGroup))]
  .map(group=>[labels[group],sidebarViews.filter(v=>v.mobileGroup===group).map(v=>v.id)]);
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
 providersPage:[["providerFallback","provider","fallback"]],
 modelsPage:[["providerBaseUrl","provider","baseUrl"],["providerModel","provider","model"],
 ...["embeddings","transcription"].flatMap(k=>[[k+"Url",k,"baseUrl"],[k+"Model",k,"model"],[k+"Protocol",k,"protocol"]]),
 ],
 repositoriesPage:[["repositoriesMode","repositories","mode"],["repositories","repositories","names"]],
 policy:[["language","language"],["rules","rules"],["tokensPerDay","budgets","tokensPerDay"],
 ["tokensPerDayPerUser","budgets","tokensPerDayPerUser" ]],
 user:[["operatorName","user","operatorName"],["approvalUsers","user","approvalUsers"]]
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
 if(page==="channelsPage")renderChannels(data);
 if(page==="providersPage"){renderProfiles(data.provider.profiles);renderPresets(data)}
 if(page==="decisionModelsPage")renderDecision(data);
 if(page==="repositoriesPage")renderOverrides(data);
 if(page==="generalPage"){$("locale").value=document.documentElement.lang;syncSegmented()}
}

function el(tag,className,text){const node=document.createElement(tag);
 if(className)node.className=className;if(text!==undefined)node.textContent=text;return node}
function statusBadge(text,tone){const badge=el("span","settings-status",text);
 badge.dataset.tone=tone||"neutral";return badge}
function iconBox(name){const box=el("div","w-8 h-8 rounded-md bg-muted flex items-center justify-center shrink-0");
 box.innerHTML=panelIcons[name]||"";const svg=box.querySelector("svg");
 if(svg){svg.setAttribute("class","w-4 h-4 text-muted-foreground")}return box}
function eyeButton(input){
 const button=el("button","absolute inset-y-0 right-0 flex items-center justify-center w-8 text-muted-foreground hover:text-foreground transition-colors");
 button.type="button";button.setAttribute("aria-label",labels.show_key);
 button.innerHTML=panelIcons.Eye;
 button.onclick=()=>{const show=input.type==="password";input.type=show?"text":"password";
  button.innerHTML=show?panelIcons.EyeOff:panelIcons.Eye;
  button.setAttribute("aria-label",show?labels.hide_key:labels.show_key)};
 return button;
}
document.addEventListener("click",e=>{
 const toggle=e.target.closest("[data-eye-toggle]");if(!toggle)return;
 const input=$(toggle.dataset.eyeToggle);if(!input)return;
 const show=input.type==="password";input.type=show?"text":"password";
 toggle.innerHTML=show?panelIcons.EyeOff:panelIcons.Eye;
 toggle.setAttribute("aria-label",show?toggle.dataset.hideLabel:toggle.dataset.showLabel);
});
function syncSegmented(){
 document.querySelectorAll("[data-segmented] button").forEach((button,index)=>{
  const value=["system","dark","light"][index];
  button.dataset.segmentedValue=value;
  const active=value===theme;button.setAttribute("aria-pressed",String(active));
  button.className="flex items-center justify-center gap-1.5 rounded px-2.5 py-1 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50 "+
   (active?"bg-background text-foreground shadow-sm":"text-muted-foreground hover:text-foreground");
 });
}
document.addEventListener("click",e=>{
 const button=e.target.closest("[data-segmented] button");if(!button)return;
 setTheme(button.dataset.segmentedValue||"system");
});
function setSwitch(node,checked){
 node.setAttribute("aria-checked",String(checked));
 node.dataset.state=checked?"checked":"unchecked";
 const thumb=node.querySelector("[data-slot=switch-thumb]");
 if(thumb)thumb.dataset.state=checked?"checked":"unchecked";
}
async function loadKeys(){
 try{providerKeys=await api("/api/providers/keys")}catch{return}
 if(["providersPage","decisionModelsPage"].includes(page)&&snapshot)fillPage();
}
function renderPresets(data){
 for(const id of presetIds){
  const preset=data.provider.presets[id];if(!preset)continue;
  const endpoint=$("preset-"+id+"-endpoint");if(endpoint&&document.activeElement!==endpoint)endpoint.value=preset.endpoint;
  const keyStatus=document.querySelector('[data-provider-key-status="'+id+'"]');
  if(keyStatus)keyStatus.textContent=providerKeys.presets[id]?labels.provider_key_configured:labels.provider_key_missing;
  renderRegistered(id,preset.registeredModels);
  renderDetected(id);
 }
}
function renderRegistered(id,models){
 const box=$("preset-"+id+"-registered");if(!box)return;box.replaceChildren();
 if(!models.length){box.append(el("p","text-xs text-muted-foreground",labels.registered_models_empty));return}
 for(const model of models){
  const row=el("div","flex items-center justify-between gap-3 rounded-lg border border-border bg-card px-3 py-2");
  row.append(el("span","text-sm font-mono truncate",model));
  const remove=el("button","button");remove.type="button";remove.dataset.variant="ghost";
  remove.setAttribute("aria-label",labels.remove_model);remove.innerHTML=panelIcons.Trash2;
  remove.onclick=()=>{capture();const d=draft("models");
   d.value.provider.presets[id].registeredModels=
    d.value.provider.presets[id].registeredModels.filter(m=>m!==model);
   renderRegistered(id,d.value.provider.presets[id].registeredModels);renderDetected(id);updateBar()};
  row.append(remove);box.append(row);
 }
}
function renderDetected(id){
 const box=$("preset-"+id+"-detected");if(!box)return;box.replaceChildren();
 const models=detectedModels[id];if(!models)return;
 const query=($("preset-"+id+"-filter")?.value||"").toLocaleLowerCase();
 const registered=new Set(draft("models").value.provider.presets[id].registeredModels);
 const visible=models.filter(m=>m.toLocaleLowerCase().includes(query));
 if(!visible.length){box.append(el("p","text-xs text-muted-foreground",labels.no_models_detected));return}
 for(const model of visible){
  const row=el("div","flex items-center justify-between gap-3 rounded-lg border border-border bg-card px-3 py-2");
  row.append(el("span","text-sm font-mono truncate",model));
  const add=el("button","button",registered.has(model)?labels.registered_already:labels.register_model);
  add.type="button";add.dataset.variant="outline";add.disabled=registered.has(model);
  add.onclick=()=>{capture();const d=draft("models");
   if(!d.value.provider.presets[id].registeredModels.includes(model))
    d.value.provider.presets[id].registeredModels.push(model);
   renderRegistered(id,d.value.provider.presets[id].registeredModels);renderDetected(id);updateBar()};
  row.append(add);box.append(row);
 }
}
function renderDecision(data){
 const decision=data.decision;if(!decision)return;
 setSwitch($("decisionEnabled"),decision.enabled);
 $("decisionProvider").value=decision.provider;
 if(document.activeElement!==$("decisionEndpoint"))$("decisionEndpoint").value=decision.endpoint||"";
 if(document.activeElement!==$("decisionModel"))$("decisionModel").value=decision.model||"";
 $("decisionMode").value=decision.mode;
 document.querySelectorAll("[data-decision-surface]").forEach(box=>{
  box.checked=decision.surfaces.includes(box.dataset.decisionSurface)});
 $("decisionKeyStatus").textContent=providerKeys.decision?labels.provider_key_configured:labels.provider_key_missing;
}
$("decisionEnabled").onclick=()=>{
 const next=$("decisionEnabled").getAttribute("aria-checked")!=="true";
 setSwitch($("decisionEnabled"),next);capture();
};
document.addEventListener("click",async e=>{
 const detect=e.target.closest("[data-provider-detect]");
 const health=e.target.closest("[data-provider-health]");
 const keySave=e.target.closest("[data-provider-key-save]");
 const keyRemove=e.target.closest("[data-provider-key-remove]");
 const manual=e.target.closest("[data-provider-register-manual]");
 const target=detect||health||keySave||keyRemove||manual;if(!target)return;
 const id=target.dataset.providerDetect||target.dataset.providerHealth||
  target.dataset.providerKeySave||target.dataset.providerKeyRemove||target.dataset.providerRegisterManual;
 try{
  if(manual){const input=$("preset-"+id+"-manual");const model=input.value.trim();if(!model)return;
   capture();const d=draft("models");
   if(!d.value.provider.presets[id].registeredModels.includes(model))
    d.value.provider.presets[id].registeredModels.push(model);
   input.value="";renderRegistered(id,d.value.provider.presets[id].registeredModels);updateBar();return}
  if(keySave){const input=$("preset-"+id+"-key");
   providerKeys=await api("/api/providers/"+id+"/key",{method:"POST",body:JSON.stringify({value:input.value})});
   input.value="";notice(labels.saved);fillPage();return}
  if(keyRemove){providerKeys=await api("/api/providers/"+id+"/key",{method:"DELETE"});
   notice(labels.saved);fillPage();return}
  const endpoint=$("preset-"+id+"-endpoint").value;
  const status=document.querySelector('[data-provider-status="'+id+'"]');
  if(detect){target.disabled=true;target.textContent=labels.detecting;
   try{const data=await api("/api/providers/"+id+"/detect",{method:"POST",body:JSON.stringify({endpoint})});
    detectedModels[id]=data.models;renderDetected(id);
    if(status){status.textContent=labels.connection_ok;status.dataset.tone="success"}
   }finally{target.disabled=false;target.textContent=labels.detect_models}
   return}
  if(health){const data=await api("/api/providers/"+id+"/health",{method:"POST",body:JSON.stringify({endpoint})});
   if(status){status.textContent=labels.connection_ok+" "+String.fromCodePoint(183)+" "+(data.health.status||"ok");status.dataset.tone="success"}
   return}
 }catch(err){
  const status=document.querySelector('[data-provider-status="'+id+'"]');
  if(status){status.textContent=labels.connection_failed;status.dataset.tone="warning"}
  notice(labels.connection_error+": "+(err.data?.detail||err.message));
 }
});
document.addEventListener("input",e=>{
 const filter=e.target.closest("[id$='-filter']");
 if(filter&&filter.id.startsWith("preset-"))renderDetected(filter.id.slice(7,-7));
});
$("decisionKeySave").onclick=async()=>{
 try{providerKeys=await api("/api/decision/key",{method:"POST",
  body:JSON.stringify({value:$("decisionKey").value})});
  $("decisionKey").value="";notice(labels.saved);fillPage()}
 catch(err){notice(labels.save_error+": "+err.message)}
};
$("decisionKeyRemove").onclick=async()=>{
 try{providerKeys=await api("/api/decision/key",{method:"DELETE"});fillPage()}
 catch(err){notice(labels.save_error+": "+err.message)}
};
$("decisionTest").onclick=async()=>{
 const box=$("decisionTestResult");box.textContent=labels.detecting;
 try{
  const data=await api("/api/decision/test",{method:"POST",body:JSON.stringify({
   provider:$("decisionProvider").value,endpoint:$("decisionEndpoint").value||undefined,
   model:$("decisionModel").value||undefined,mode:$("decisionMode").value})});
  box.textContent=labels.decision_test_result+": "+(data.health.status||"ok")+" "+
   String.fromCodePoint(183)+" "+data.evaluation.audit.status+" "+
   String.fromCodePoint(183)+" "+data.evaluation.audit.elapsed_ms+"ms";
 }catch(err){box.textContent=labels.connection_failed+": "+(err.data?.detail||err.message)}
};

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
   ["profile",labels.profile_kind,["","openai","openrouter"]],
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
  const keyField=el("label",null,labels.profile_key);
  const keyWrap=el("div","relative");
  const keyInput=document.createElement("input");keyInput.type="password";
  keyInput.autocomplete="off";keyInput.placeholder=labels.api_key;
  keyInput.className="h-8 pr-8 text-xs font-mono";
  keyWrap.append(keyInput,eyeButton(keyInput));keyField.append(keyWrap);card.append(keyField);
  const keyRow=el("div","flex flex-wrap items-center gap-2");
  const keySave=el("button","button",labels.save_profile_key);keySave.type="button";
  keySave.dataset.variant="outline";
  keySave.onclick=async()=>{if(!profile.name){notice(labels.name);return}
   try{providerKeys=await api("/api/profiles/"+encodeURIComponent(profile.name)+"/key",
    {method:"POST",body:JSON.stringify({value:keyInput.value})});
    keyInput.value="";notice(labels.saved);fillPage()}
   catch(err){notice(labels.save_error+": "+err.message)}};
  keyRow.append(keySave,
   el("span","text-xs text-muted-foreground",
    providerKeys.profiles[profile.name]?labels.provider_key_configured:labels.provider_key_missing));
  card.append(keyRow);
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
  for(const id of presetIds){
   const endpoint=$("preset-"+id+"-endpoint");
   if(endpoint&&endpoint.value)d.value.provider.presets[id].endpoint=endpoint.value;
  }
 }
 if(page==="decisionModelsPage"){
  d.value.decision={
   enabled:$("decisionEnabled").getAttribute("aria-checked")==="true",
   provider:$("decisionProvider").value,
   ...($("decisionEndpoint").value?{endpoint:$("decisionEndpoint").value}:{}),
   ...($("decisionModel").value?{model:$("decisionModel").value}:{}),
   mode:$("decisionMode").value,
   surfaces:[...document.querySelectorAll("[data-decision-surface]:checked")]
    .map(box=>box.dataset.decisionSurface),
  };
 }
 if(page==="channelsPage"){
  document.querySelectorAll("[data-channel]").forEach(el=>d.value.channels[el.dataset.channel].enabled=el.checked);
  document.querySelectorAll("[data-channel-field]").forEach(el=>d.value.channels[el.dataset.channelField][el.dataset.key]=lines(el.value));
 }
 if(page==="repositoriesPage")d.value.repositoryOverrides=clone(overrides);
 updateBar();
}
document.addEventListener("input",capture);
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
 syncSegmented();
 document.querySelectorAll("[data-theme-choice]").forEach(el=>el.setAttribute("aria-pressed",String(el.dataset.themeChoice===theme)));
}
function setTheme(value){theme=value;try{localStorage.setItem("vectora-panel-theme",theme)}catch{}applyTheme()}
document.querySelectorAll("[data-theme-choice]").forEach(el=>el.onclick=()=>setTheme(el.dataset.themeChoice));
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
  labels=next;pages=buildPages();document.documentElement.lang=locale;$("locale").value=locale;
  if(persist)try{localStorage.setItem("vectora-panel-locale",locale)}catch{}
  renderMore();filterSidebar();navigate(page);
 }catch(e){notice(e.message)}
}
$("locale").onchange=()=>changeLocale($("locale").value);
function isActionable(pr){return !!botLogin&&Array.isArray(pr.requestedReviewers)&&pr.requestedReviewers.some(login=>login.toLowerCase()===botLogin.toLowerCase())}
function renderTriage(){
 const list=$("triageList"), detail=$("triageDetail"), search=$("triageSearch").value.trim().toLowerCase();
 const repository=$("triageRepository").value;
 const actionable=pullRequests.filter(isActionable);
 $("triageActionCount").textContent=actionable.length;$("triageAllCount").textContent=pullRequests.length;
 document.querySelectorAll("[data-triage-view]").forEach(button=>button.setAttribute("aria-pressed",String(button.dataset.triageView===triageView)));
 const source=triageView==="action"?actionable:pullRequests;
 const visible=source.filter(pr=>(!repository||pr.repository===repository)&&
  (!search||[pr.title,pr.repository,pr.author||"",String(pr.number)].join(" ").toLowerCase().includes(search)));
 list.replaceChildren();
 if(!visible.length){const empty=el("p","text-sm text-muted-foreground",source.length?labels.triage_empty:triageView==="all"?labels.triage_empty_all:labels.triage_empty);list.append(empty)}
 for(const pr of visible){
  const button=document.createElement("button");button.type="button";button.className="triage-item";
  if(selectedPullRequest?.repository===pr.repository&&selectedPullRequest?.number===pr.number)button.setAttribute("aria-current","true");
  const title=el("strong","triage-item-title",pr.title);const repo=el("span","triage-item-meta",pr.repository+" #"+pr.number);
  const author=el("span","triage-item-meta",pr.author||labels.unknown);button.append(title,repo,author);
  if(isActionable(pr))button.append(statusBadge(labels.triage_requested,"info"));
  button.onclick=()=>{selectedPullRequest=pr;renderTriage()};list.append(button);
 }
 if(!selectedPullRequest||!visible.some(pr=>pr.repository===selectedPullRequest.repository&&pr.number===selectedPullRequest.number))selectedPullRequest=visible[0]||null;
 detail.replaceChildren();
 if(selectedPullRequest){const pr=selectedPullRequest;
  detail.append(el("h2","triage-detail-title",pr.title));
  detail.append(el("p","triage-item-meta",pr.repository+" #"+pr.number));
  const rows=[[labels.triage_author,pr.author||labels.unknown],[labels.triage_branches,pr.base+" → "+pr.head],
   [labels.triage_updated,new Date(pr.updatedAt).toLocaleString(document.documentElement.lang)]];
  for(const [name,value] of rows){const row=el("div","triage-detail-row");row.append(el("span","text-muted-foreground",name),el("span","",value));detail.append(row)}
  if(pr.draft)detail.append(statusBadge(labels.triage_draft,"neutral"));
  if(isActionable(pr))detail.append(statusBadge(labels.triage_requested,"info"));
  if(pr.labels?.length){const labelRow=el("div","triage-labels");for(const name of pr.labels)labelRow.append(statusBadge(name,"neutral"));detail.append(labelRow)}
  const link=el("a","button mt-3",labels.triage_open_github);link.href=pr.url;link.target="_blank";link.rel="noopener noreferrer";detail.append(link);
 }else detail.append(el("p","text-sm text-muted-foreground",labels.triage_select_pr));
 const status=$("triageStatus");status.textContent=triageMessage|| (unavailableRepositories.length?labels.triage_partial:"");
}
async function loadTriage(){
 const status=$("triageStatus");triageMessage=labels.loading;status.textContent=triageMessage;
 try{
  const data=await api("/api/triage/pull-requests");
  if(!data.configured){pullRequests=[];botLogin=null;unavailableRepositories=[];triageMessage=labels.triage_unconfigured;renderTriage();return}
  pullRequests=Array.isArray(data.pullRequests)?data.pullRequests:[];botLogin=data.botLogin||null;
  triageMessage="";
  unavailableRepositories=Array.isArray(data.unavailableRepositories)?data.unavailableRepositories:[];
  const select=$("triageRepository"),current=select.value,names=[...new Set(pullRequests.map(pr=>pr.repository))].sort();
  select.replaceChildren(new Option(labels.triage_all_repositories,""),...names.map(name=>new Option(name,name)));
  select.value=names.includes(current)?current:"";renderTriage();
 }catch{pullRequests=[];botLogin=null;unavailableRepositories=[];triageMessage=labels.triage_unavailable;renderTriage()}
}
document.querySelectorAll("[data-triage-view]").forEach(button=>button.onclick=()=>{triageView=button.dataset.triageView;renderTriage()});
$("triageSearch").addEventListener("input",renderTriage);$("triageRepository").addEventListener("change",renderTriage);
$("triageRefresh").onclick=loadTriage;
function renderAutomations(){
 const box=$("prAutomationSummary");if(!snapshot){box.replaceChildren();return}box.replaceChildren();
 const github=snapshot.channels.github, scope=snapshot.repositories.mode==="all"?labels.all_repos:snapshot.repositories.names.length+" "+labels.repositories;
 const model=snapshot.provider.model||labels.unknown, decision=snapshot.decision.enabled?labels.triage_enabled:labels.triage_disabled;
 const rows=[[labels.triage_github_state,github.enabled?labels.triage_enabled:labels.triage_disabled,"channelsPage",labels.triage_edit_channels],
  [labels.triage_repositories_state,scope,"repositoriesPage",labels.triage_edit_repositories],
  [labels.models,model,"modelsPage",labels.models],
  [labels.decision_models,decision+(snapshot.decision.model?" · "+snapshot.decision.model:""),"decisionModelsPage",labels.decision_models]];
 for(const [title,value,pageId,action] of rows){const card=el("section","card automation-row");card.append(el("h2","",title),el("p","text-sm text-muted-foreground",value));
  const button=el("button","button",action);button.type="button";button.dataset.page=pageId;button.onclick=()=>navigate(pageId,true);card.append(button);box.append(card)}
}
async function connect(){
 try{
  const session=await api("/api/session");adoptIdentity(session.identity,session.csrf);
  account=await api("/api/account");renderAccountIdentity();
  await loadOAuthProviders();
  if(!account.connected){$("wizard").hidden=false;resumeOAuth();$("wizardEmail").focus();return}
  $("wizard").hidden=true;
  const data=await api("/api/config");snapshot=data.config;revisions=data.revisions;
  const s=await api("/api/status");$("version").textContent=s.version;
  await loadAccount();loadIntegrations().catch(()=>{});loadKeys();
  navigate("triage");loadTriage();
 }catch(e){notice(labels.connection_error+": "+e.message)}
}
function summary(el,rows,empty){el.replaceChildren();if(!rows.length){el.textContent=empty;return}
 for(const text of rows){const p=document.createElement("p");p.textContent=text;el.append(p)}}
async function loadStorage(){
 const data=await api("/api/storage"),box=$("storageStats");
 summary(box,[[labels.database,data.database],[labels.config_file,data.config],[labels.credentials_file,data.credentials]]
 .map(([name,file])=>name+" "+String.fromCodePoint(183)+" "+file.path+" "+String.fromCodePoint(183)+" "+file.bytes+" B"),"");
}
function renderAccountIdentity(){
 const display=account?.name||account?.email||(account?.connected?labels.account:labels.loading);
 const tier=account?.tier?account.tier.charAt(0).toUpperCase()+account.tier.slice(1):"";
 const initials=(account?.name?account.name.trim().split(/\s+/).slice(0,2).map(w=>w[0]).join("")
  :(account?.email||display)[0]||"").toUpperCase();
 document.querySelectorAll("[data-account-name]").forEach(el=>el.textContent=display);
 document.querySelectorAll("[data-account-plan]").forEach(el=>
  el.textContent=tier?labels.plan+" "+String.fromCodePoint(183)+" "+tier:"");
 document.querySelectorAll("[data-account-avatar]").forEach(el=>{
  el.replaceChildren();
  if(account?.avatarUrl){const img=document.createElement("img");img.src=account.avatarUrl;
   img.alt="";img.referrerPolicy="no-referrer";
   img.onerror=()=>{el.replaceChildren();el.textContent=initials};el.append(img)}
  else el.textContent=initials;
 });
}
async function loadAccount(){
 account=await api("/api/account");renderAccountIdentity();
 const el=$("accountStatus");
 if(account.connected){
  el.textContent=[labels.account_connected,account.name,account.email,account.tier]
   .filter(Boolean).join(" "+String.fromCodePoint(183)+" ");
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
async function wizardLogin(path,body){
 try{
  account=await api(path,{method:"POST",body:JSON.stringify(body)});
  adoptIdentity(account.identity,account.csrf);
  $("wizardPassword").value="";$("wizardToken").value="";$("wizardError").textContent="";
  $("wizard").hidden=true;await connect();
 }catch(e){$("wizardError").textContent=labels.connection_error+": "+e.message}
}
$("wizardConnect").onclick=()=>wizardLogin("/api/account/login",
 {email:$("wizardEmail").value,password:$("wizardPassword").value});
$("wizardTokenConnect").onclick=()=>wizardLogin("/api/account/token",
 {token:$("wizardToken").value});
$("accountTokenConnect").onclick=async()=>{
 try{
  account=await api("/api/account/token",{method:"POST",
   body:JSON.stringify({token:$("accountToken").value})});
  adoptIdentity(account.identity,account.csrf);
  $("accountToken").value="";await loadAccount();loadIntegrations().catch(()=>{});
 }catch(e){$("message").textContent=labels.connection_error+": "+e.message}
};
$("accountDisconnect").onclick=async()=>{
 try{await api("/api/account/logout",{method:"POST"});await loadAccount();
  if(!account.connected){snapshot=null;await loadOAuthProviders();$("wizard").hidden=false}}
 catch(e){$("message").textContent=labels.connection_error+": "+e.message}
};
let oauthProviders=[],oauthFlow=null;
function oauthErrorText(code){return labels["oauth_error_"+code]||labels.oauth_error_generic}
function renderOAuthButtons(){
 document.querySelectorAll("[data-oauth-buttons]").forEach(box=>{
  let any=false;
  box.querySelectorAll("[data-oauth-provider]").forEach(button=>{
   const show=oauthProviders.includes(button.dataset.oauthProvider);
   button.hidden=!show;if(show)any=true;
  });
  box.hidden=!any;
 });
}
async function loadOAuthProviders(){
 try{const data=await api("/api/account/oauth/providers");
  oauthProviders=Array.isArray(data.providers)?data.providers:[]}
 catch{oauthProviders=[]}
 renderOAuthButtons();return oauthProviders;
}
function setOAuthBusy(context,busy,message){
 document.querySelectorAll('[data-oauth-context="'+context+'"]').forEach(button=>button.disabled=busy);
 const status=document.querySelector('[data-oauth-status="'+context+'"]');
 if(status){status.textContent=message||"";status.hidden=!message}
 const cancel=document.querySelector('[data-oauth-cancel="'+context+'"]');
 if(cancel)cancel.hidden=!busy;
}
function showOAuthError(context,text){
 setOAuthBusy(context,false,text);
 if(context==="wizard")$("wizardError").textContent=text;else notice(text);
}
function clearOAuthPending(){try{sessionStorage.removeItem("vectora-oauth-pending")}catch{}}
async function pollOAuth(){
 const flow=oauthFlow;if(!flow)return;
 while(!flow.cancelled&&Date.now()<flow.expiresAt){
  try{
   const result=await api("/api/account/oauth/"+flow.provider+"/result/"+flow.state,{method:"POST"});
   if(result.flowStatus==="connected"){
    clearOAuthPending();oauthFlow=null;setOAuthBusy(flow.context,false);
    account=result;adoptIdentity(result.identity,result.csrf);renderAccountIdentity();
    $("wizardError").textContent="";$("wizard").hidden=true;await connect();return;
   }
  }catch(e){
   if(flow.cancelled)return;
   clearOAuthPending();oauthFlow=null;showOAuthError(flow.context,oauthErrorText(e.message));return;
  }
  await new Promise(resolve=>setTimeout(resolve,1500));
 }
 if(flow.cancelled)return;
 clearOAuthPending();oauthFlow=null;showOAuthError(flow.context,labels.oauth_timeout);
}
async function startOAuth(provider,context){
 if(oauthFlow)return;
 const popup=window.open("","_blank");if(popup)popup.opener=null;
 setOAuthBusy(context,true,labels.oauth_waiting);
 if(context==="wizard")$("wizardError").textContent="";
 try{
  const started=await api("/api/account/oauth/"+provider+"/start",{method:"POST"});
  oauthFlow={provider,state:started.state,context,
   expiresAt:Date.now()+(started.expiresIn||300)*1000,cancelled:false};
  try{sessionStorage.setItem("vectora-oauth-pending",JSON.stringify(oauthFlow))}catch{}
  if(popup){popup.location.href=started.authorizationUrl;await pollOAuth()}
  else window.location.href=started.authorizationUrl;
 }catch(e){popup?.close();showOAuthError(context,oauthErrorText(e.message))}
}
function resumeOAuth(){
 if(oauthFlow)return;
 let pending=null;
 try{pending=JSON.parse(sessionStorage.getItem("vectora-oauth-pending")||"null")}catch{}
 if(!pending?.state||!pending.provider||pending.expiresAt<=Date.now()){clearOAuthPending();return}
 oauthFlow={...pending,cancelled:false};
 setOAuthBusy(oauthFlow.context,true,labels.oauth_waiting);
 pollOAuth();
}
document.querySelectorAll("[data-oauth-provider]").forEach(button=>
 button.onclick=()=>startOAuth(button.dataset.oauthProvider,button.dataset.oauthContext));
document.querySelectorAll("[data-oauth-cancel]").forEach(button=>{
 button.onclick=async()=>{
  const flow=oauthFlow;if(!flow)return;
  flow.cancelled=true;oauthFlow=null;clearOAuthPending();
  try{await api("/api/account/oauth/"+flow.provider+"/cancel/"+flow.state,{method:"POST"})}catch{}
  showOAuthError(flow.context,labels.oauth_cancelled);
 };
});

function renderChannels(data){
 const box=$("channels");box.replaceChildren();
 const q=$("integrationSearch").value.toLocaleLowerCase().trim();
 const names=Object.keys(data.channels).filter(name=>!q||name.includes(q));
 if(!names.length)return;
 box.append(el("p","text-xs font-medium text-muted-foreground uppercase tracking-wide",labels.group_channels));
 for(const name of names){
  const settings=data.channels[name];
  const card=el("div","rounded-lg border border-border bg-card");
  const head=el("div","flex items-center gap-3 p-3");
  head.append(iconBox("MessageSquare"));
  const identity=el("div","flex-1 min-w-0");
  const titleRow=el("div","flex items-center gap-2");
  titleRow.append(el("span","text-sm font-medium",name),
   statusBadge(settings.enabled?labels.channel_enabled:labels.channel_disabled,
    settings.enabled?"success":"neutral"));
  identity.append(titleRow,el("p","text-xs text-muted-foreground truncate",labels.channels_desc));
  head.append(identity);
  const expand=el("button","button");expand.type="button";expand.dataset.variant="ghost";
  expand.className="button h-7 w-7 p-0";expand.innerHTML=panelIcons.ChevronDown;
  expand.setAttribute("aria-label",labels.expand);
  head.append(expand);card.append(head);
  const body=el("div","px-3 pb-3 space-y-2 border-t pt-3");body.hidden=true;
  const toggleLabel=el("label","flex items-center gap-2 text-xs text-foreground");
  const check=document.createElement("input");check.type="checkbox";
  check.checked=settings.enabled;check.dataset.channel=name;
  toggleLabel.append(check,document.createTextNode(labels.enabled));body.append(toggleLabel);
  for(const key of ["allowedUsers","allowedThreads"]){
   const label=el("label",null,key==="allowedUsers"?labels.allowed_users:"Threads");
   const area=document.createElement("textarea");
   area.dataset.channelField=name;area.dataset.key=key;
   area.value=settings[key].join("\n");label.append(area);body.append(label);
  }
  expand.onclick=()=>{body.hidden=!body.hidden;
   expand.innerHTML=body.hidden?panelIcons.ChevronDown:panelIcons.ChevronUp;
   expand.setAttribute("aria-label",body.hidden?labels.expand:labels.collapse)};
  card.append(body);box.append(card);
 }
}
const integrationGroups=[
 ["group_git",["github","gitlab"]],
 ["group_ai",["gemini","openai","anthropic","cohere","tavily","openrouter","cloudflare","ollama","llamacpp"]],
 ["group_google",["google","google-drive","gmail","google-calendar","google-docs","google-sheets","google-slides","google-forms","google-photos","google-tasks","google-contacts","google-classroom","google-analytics","google-search-console","google-ads","youtube"]],
 ["group_communication",["slack","telegram","discord","email-connect","microsoft-teams","zoom","reddit","x","twitch","tiktok","instagram","threads","facebook-pages","pinterest","spotify","linkedin"]],
 ["group_productivity",["linear","jira","notion","asana","clickup","todoist","monday","airtable","figma","canva","dropbox","confluence","bitbucket","hubspot","mailchimp","pipedrive"]],
 ["group_smart_home",["home-assistant"]],
 ["group_email",["resend","sendgrid","mailgun","outlook-mail"]],
 ["group_other",null],
];
function integrationCard(item){
 const card=el("div","rounded-lg border border-border bg-card");
 const head=el("div","flex items-center gap-3 p-3");
 if(item.parent){head.append(iconBox("Link2"))}
 else if(Object.hasOwn(providerIcons,item.id)){
  const box=el("div","w-8 h-8 rounded-md bg-muted flex items-center justify-center shrink-0");
  const mark=el("span","provider-mark");mark.innerHTML=providerIcons[item.id];
  box.append(mark);head.append(box);
 }else head.append(iconBox(item.kind==="apikey"?"KeyRound":"GitBranch"));
 const identity=el("div","flex-1 min-w-0");
 const titleRow=el("div","flex items-center gap-2");
 titleRow.append(el("span","text-sm font-medium",item.name),
  statusBadge(item.credentialExpired?labels.expired_credential:
   item.connected?labels.connected_state_label:labels.disconnected_label,
   item.credentialExpired?"warning":item.connected?"success":"neutral"));
 identity.append(titleRow,el("p","text-xs text-muted-foreground truncate",item.description));
 head.append(identity);
 if(item.parent){card.append(head);return card}
 const expand=el("button","button");expand.type="button";expand.dataset.variant="ghost";
 expand.className="button h-7 w-7 p-0";expand.innerHTML=panelIcons.ChevronDown;
 expand.setAttribute("aria-label",labels.expand);head.append(expand);card.append(head);
 const body=el("div","px-3 pb-3 space-y-2 border-t pt-3");body.hidden=true;
 expand.onclick=()=>{body.hidden=!body.hidden;
  expand.innerHTML=body.hidden?panelIcons.ChevronDown:panelIcons.ChevronUp;
  expand.setAttribute("aria-label",body.hidden?labels.expand:labels.collapse)};
 if(item.kind!=="apikey"){
  const oauthRow=el("div","flex items-center justify-between");
  if(item.oauthConnected){
   oauthRow.append(el("span","text-xs text-muted-foreground",labels.oauth_active));
   const off=el("button","button",labels.disconnect);off.type="button";
   off.dataset.variant="outline";off.className="button h-7 text-xs text-destructive";
   off.onclick=async()=>{if(!confirm(labels.disconnect))return;
    try{await api("/api/integrations/"+item.id,{method:"DELETE"});await loadIntegrations()}
    catch(e){notice(labels.connection_error+": "+e.message)}};
   oauthRow.append(off);
  }else{
   oauthRow.append(el("span","text-xs text-muted-foreground",item.description));
   const oauth=el("button","button",item.oauthConfigured?labels.connect_oauth:labels.oauth_unavailable);
   oauth.type="button";oauth.className="button h-7 text-xs";
   oauth.disabled=!item.oauthConfigured;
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
    }catch(e){popup?.close();notice(labels.connection_error+": "+e.message)}
   };
   oauthRow.append(oauth);
  }
  body.append(oauthRow);
 }
 const keyRow=el("div","flex gap-2");
 const keyWrap=el("div","relative flex-1");
 const key=document.createElement("input");key.type="password";
 key.placeholder=labels.api_key;key.autocomplete="off";
 key.className="h-8 pr-8 text-xs font-mono";
 keyWrap.append(key,eyeButton(key));
 const save=el("button","button",labels.save_key);save.type="button";
 save.className="button h-8 shrink-0";
 save.onclick=async()=>{
  try{await api("/api/integrations/"+item.id+"/key",{method:"POST",
   body:JSON.stringify({value:key.value})});key.value="";await loadIntegrations()}
  catch(e){notice(labels.save_error+": "+e.message)}
 };
 keyRow.append(keyWrap,save);body.append(keyRow);
 const foot=el("div","flex items-center justify-between");
 if(item.connected){
  const remove=el("button","button",labels.remove_key);remove.type="button";
  remove.dataset.variant="ghost";
  remove.className="button h-6 px-2 text-xs text-muted-foreground hover:text-destructive";
  remove.onclick=async()=>{if(!confirm(labels.disconnect))return;
   try{await api("/api/integrations/"+item.id,{method:"DELETE"});await loadIntegrations()}
   catch(e){notice(labels.connection_error+": "+e.message)}};
  foot.append(remove);
 }
 if(item.docsUrl){
  const docs=el("a","flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground ml-auto",labels.get_key);
  docs.href=item.docsUrl;docs.target="_blank";docs.rel="noopener noreferrer";
  const ext=el("span");ext.innerHTML=panelIcons.ExternalLink;docs.append(ext);foot.append(docs);
 }
 body.append(foot);card.append(body);
 return card;
}
function renderIntegrations(){
 const q=$("integrationSearch").value.toLocaleLowerCase().trim();
 const box=$("integrationList");box.replaceChildren();
 const active=integrations.filter(item=>item.connected).length;
 $("integrationsSummary").textContent=active+" "+String.fromCodePoint(183)+" "+labels.integrations_active_summary;
 if(snapshot)renderChannels(drafts.channels?.value||snapshot);
 const claimed=new Set(integrationGroups.flatMap(([,ids])=>ids||[]));
 for(const [labelKey,ids] of integrationGroups){
  const items=integrations.filter(item=>
   (ids?ids.includes(item.id):!claimed.has(item.id))&&
   (!q||(item.name+" "+item.id).toLocaleLowerCase().includes(q)));
  if(!items.length)continue;
  const group=el("div","space-y-2");
  group.append(el("p","text-xs font-medium text-muted-foreground uppercase tracking-wide",labels[labelKey]));
  for(const item of items)group.append(integrationCard(item));
  box.append(group);
 }
}
async function loadIntegrations(){
 const data=await api("/api/integrations");integrations=data.integrations;renderIntegrations();
}
$("integrationSearch").oninput=renderIntegrations;

renderMore();applyTheme();navigate("triage");
let initialLocale=null;try{initialLocale=localStorage.getItem("vectora-panel-locale")}catch{}
if(initialLocale&&initialLocale!==document.documentElement.lang)changeLocale(initialLocale,false);
connect();
`;
