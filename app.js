"use strict";
const $=id=>document.getElementById(id);
const base={characters:[],recipes:[],missingRecipes:null,exportedAt:null,sync:null};
const professions={
 Enchanting:{singular:"enchanter",plural:"enchanters",spell:7411,icon:"trade_engraving"},
 Engineering:{singular:"engineer",plural:"engineers",spell:4036,icon:"trade_engineering"},
 Alchemy:{singular:"alchemist",plural:"alchemists",spell:2259,icon:"trade_alchemy"},
 Blacksmithing:{singular:"blacksmith",plural:"blacksmiths",spell:2018,icon:"trade_blacksmithing"},
 Leatherworking:{singular:"leatherworker",plural:"leatherworkers",spell:2108,icon:"trade_leatherworking"},
 Tailoring:{singular:"tailor",plural:"tailors",spell:3908,icon:"trade_tailoring"},
 Cooking:{singular:"cook",plural:"cooks",spell:2550,icon:"inv_misc_food_15"}
};
const professionNames=Object.keys(professions);
const professionName=v=>professionNames.find(p=>p.toLowerCase()===clean(v).toLowerCase());
const favKey="team-numen-professions-favorites-v1";
const nameOf=v=>typeof v==="string"?v:typeof v?.en_US==="string"?v.en_US:typeof v?.en_GB==="string"?v.en_GB:(v&&typeof v==="object"?Object.values(v).find(x=>typeof x==="string")||"":"");
const clean=v=>nameOf(v).replace(/\|c[0-9a-f]{8}|\|r/gi,"").replace(/\|H[^|]*\|h([^|]*)\|h/g,"$1").replace(/\|T[^|]*\|t/g,"").trim().slice(0,2000);
const asCount=v=>v!==null&&v!==undefined&&v!==""&&Number.isFinite(Number(v))&&Number(v)>=0?Math.trunc(Number(v)):null;
const slotPatterns=[[/two.hand|2.hand|2h weapon/i,"Two-handed weapon"],[/\bweapon(s)?\b|one.hand/i,"Weapon"],[/bracers?|wrist/i,"Bracer"],[/cloak|back/i,"Cloak"],[/gloves?|hands/i,"Gloves"],[/chest|robe/i,"Chest"],[/boots?|feet/i,"Boots"],[/shield/i,"Shield"],[/shoulder/i,"Shoulders"],[/head|helm/i,"Head"],[/legs?|pants/i,"Legs"],[/\brings?\b/i,"Ring"],[/belt|waist/i,"Waist"],[/\brods?\b|\bwands?\b/i,"Rods & tools"],[/\boils?\b/i,"Oils"],[/disenchant/i,"Disenchanting"]];
function slotFor(name,category){const original=clean(category)||"";const generic=/^(enchanting|enchantments?|enchant|unknown|other|classic|recipes?)$/i;
  // Prefer the actual equipment target in an English recipe name over broad in-game categories.
  for(const [re,c] of slotPatterns){if(re.test(name))return c;}
  for(const [re,c] of slotPatterns){if(re.test(original))return c;}
  return original&&!generic.test(original)?original:"Other";}
const idValue=v=>{const x=String(v??"");return /^\d+$/.test(x)&&Number.isSafeInteger(Number(x))&&Number(x)>0?String(Number(x)):null;};
const bounded=(v,max)=>Number.isSafeInteger(v)&&v>=0&&v<=max;
function validateSnapshot(input){
 if(!input||typeof input!=="object"||Array.isArray(input)||input.schema!==1)throw new Error("Expected an addon export with schema 1.");
 const profession=professionName(input.profession);
 if(!profession)throw new Error("Unsupported profession export.");
 if(typeof input.character!=="string"||!clean(input.character)||input.character.length>100||/[<>\u0000-\u001f]/.test(input.character))throw new Error("Missing or invalid character name.");
 const character=clean(input.character),region=clean(input.region).toUpperCase()||"EU";
 if(!["EU","US","KR","TW","CN"].includes(region))throw new Error("Invalid region.");
 if(!Array.isArray(input.recipes)||input.recipes.length>3000)throw new Error("Invalid recipe list.");
 const exportedAt=typeof input.exportedAt==="string"&&Number.isFinite(Date.parse(input.exportedAt))?new Date(input.exportedAt).toISOString():null;
 if(!exportedAt)throw new Error("Missing or invalid export timestamp.");
 if(!bounded(input.skill,10000)||!bounded(input.maxSkill,10000)||input.skill>input.maxSkill)throw new Error("Invalid profession skill.");
 const recipes=normalizeRecipes(input.recipes,profession);
 return {schema:1,character,region,faction:clean(input.faction),profession,source:input.source==="Blizzard API"?"Blizzard API":"WoW Forever addon",exportedAt,skill:input.skill,maxSkill:input.maxSkill,recipes};
}
function normalizeRecipes(rawRecipes,profession){
 if(!Array.isArray(rawRecipes)||rawRecipes.length>5000)throw new Error("Invalid recipe list.");
 const seen=new Set(),recipes=[];
 for(const raw of rawRecipes){
  if(!raw||typeof raw!=="object"||Array.isArray(raw))throw new Error("Invalid recipe.");
  const id=idValue(raw.id),name=clean(raw.name);
  if(!id||!name||raw.learned===false||seen.has(id))throw new Error("Invalid or duplicate learned recipe.");
  seen.add(id);
  let reagents=null;
  if(raw.reagents!==null&&raw.reagents!==undefined){
   if(!Array.isArray(raw.reagents)||raw.reagents.length>100)throw new Error("Invalid materials for recipe "+id+".");
   reagents=raw.reagents.map(m=>{
    if(!m||typeof m!=="object"||!idValue(m.id)||!bounded(m.quantity,10000)||m.quantity===0)throw new Error("Invalid material for recipe "+id+".");
    if(m.alternatives!==undefined&&(!Array.isArray(m.alternatives)||m.alternatives.length>50))throw new Error("Invalid material alternatives.");
    return {id:Number(idValue(m.id)),name:clean(m.name)||"Item #"+idValue(m.id),quantity:m.quantity,alternatives:(m.alternatives||[]).map(clean).filter(Boolean)};
   });
  }
  recipes.push({id,name,profession,category:profession==="Enchanting"?slotFor(name,raw.sourceCategory??raw.category):clean(raw.sourceCategory??raw.category)||"Other",sourceCategory:clean(raw.sourceCategory??raw.category),description:clean(raw.description),difficulty:asCount(raw.difficulty),reagents,favorite:raw.favorite===true});
 }
 return recipes;
}
function memberKey(c){return c.region.toLowerCase()+"::"+c.character.normalize("NFKC").toLowerCase();}
function normalizeSync(input){
 if(input===undefined||input===null)return null;
 if(!input||typeof input!=="object"||Array.isArray(input)||typeof input.syncedAt!=="string"||!Number.isFinite(Date.parse(input.syncedAt)))throw new Error("Invalid API synchronization metadata.");
 const result={syncedAt:new Date(input.syncedAt).toISOString()};
 for(const field of ["unavailableProfiles","incompleteProfiles","unmappedRecipeIds","unknownMaterialLists"]){
  if(!bounded(input[field],100000))throw new Error("Invalid synchronization count.");
  result[field]=input[field];
 }
 for(const field of ["staticRecipes","staticKnownOverlap","missingRecipes","missingUnmappedRecipeIds","missingExcludedRecipeIds","missingUnknownMaterialLists"]){
  if(input[field]!==undefined){
   if(!bounded(input[field],100000))throw new Error("Invalid static catalogue count.");
   result[field]=input[field];
  }
 }
 return result;
}
function normalizeGuild(input,profession="Enchanting"){
 if(!professionNames.includes(profession))throw new Error("Unsupported guild profession.");
 if(!input||input.schema!==1||!Array.isArray(input.characters)||input.characters.length>200)throw new Error("Invalid guild catalog.");
 const seen=new Set();
 const characters=input.characters.map(validateSnapshot).map(c=>{
  if(c.profession!==profession)throw new Error("Character profession does not match catalogue.");
  const key=memberKey(c);
  if(seen.has(key))throw new Error("Duplicate character: "+c.character);
  seen.add(key);return {...c,key};
 }).sort((a,b)=>a.character.localeCompare(b.character,"en",{sensitivity:"base"}));
 const sync=normalizeSync(input.sync);
 let missingRecipes=null;
 if(input.missingRecipes!==undefined){
  if(!sync||!Array.isArray(input.missingRecipes))throw new Error("Missing recipes require synchronized static data.");
  const knownIds=new Set(characters.flatMap(c=>c.recipes.map(r=>r.id)));
  const statuses=new Map(input.missingRecipes.map(raw=>{
   const status=raw?.availability??"unverified";
   if(!["available","unverified","hidden"].includes(status))throw Error("Invalid missing recipe availability.");
   return [idValue(raw?.id),status];
  }));
  missingRecipes=normalizeRecipes(input.missingRecipes,profession).map(r=>{
   if(knownIds.has(r.id))throw new Error("Missing recipe overlaps with known recipe.");
   return {...r,availability:statuses.get(r.id),missing:true,providers:[],materialConflict:false,favorite:false};
  }).sort((a,b)=>recipeGroup(a).localeCompare(recipeGroup(b),"en")||a.name.localeCompare(b.name,"en"));
  if(sync.missingRecipes!==missingRecipes.length||!bounded(sync.staticRecipes,5000)||!sync.staticRecipes||!bounded(sync.staticKnownOverlap,sync.staticRecipes)||sync.staticKnownOverlap+missingRecipes.length>sync.staticRecipes||sync.missingUnknownMaterialLists!==missingRecipes.filter(r=>r.reagents===null).length)throw new Error("Inconsistent missing recipe counts.");
 }
 return {characters,missingRecipes,sync,exportedAt:characters.reduce((latest,c)=>!latest||c.exportedAt>latest?c.exportedAt:latest,null)};
}
function normalizeCatalog(input){
 if(!input||typeof input!=="object")throw new Error("Invalid catalogue.");
 if(input.schema===1)return {Enchanting:normalizeGuild(input)};
 if(input.schema!==2||input.guild!=="Team nuMen"||!Array.isArray(input.professions)||!(input.professions.length===professionNames.length||input.professions.length===2))throw new Error("Invalid multi-profession catalogue.");
 const result={};
 for(const entry of input.professions){
  if(!entry||!professionNames.includes(entry.profession)||Object.hasOwn(result,entry.profession))throw new Error("Invalid or duplicate profession.");
  result[entry.profession]=normalizeGuild({schema:1,characters:entry.characters,sync:entry.sync,missingRecipes:entry.missingRecipes},entry.profession);
 }
 if(!Object.hasOwn(result,"Enchanting")||!Object.hasOwn(result,"Engineering"))throw new Error("Missing required profession.");
 return result;
}
// Same spell ID = same recipe. Preserve providers and select a known material
// list, preferring the selected character or latest complete export.
function materialSignature(recipe){
 if(recipe.reagents===null)return null;
 // Reagent identity and quantity matter, not cached names or UI order.
 return JSON.stringify(recipe.reagents.map(x=>[x.id,x.quantity]).sort((a,b)=>a[0]-b[0]||a[1]-b[1]));
}
function mergeRecipes(characters,selectedKey=""){
 const map=new Map();
 for(const c of characters)for(const r of c.recipes){
  const provider={key:c.key,character:c.character,region:c.region,skill:c.skill,maxSkill:c.maxSkill,source:c.source,exportedAt:c.exportedAt,recipe:r};
  if(!map.has(r.id))map.set(r.id,[]);
  map.get(r.id).push(provider);
 }
 const rows=[];
 for(const [id,providers] of map){
  if(selectedKey&&!providers.some(p=>p.key===selectedKey))continue;
  const preferred=providers.find(p=>p.key===selectedKey);
  const recent=[...providers].sort((a,b)=>(b.recipe.reagents!==null)-(a.recipe.reagents!==null)||b.exportedAt.localeCompare(a.exportedAt)||a.character.localeCompare(b.character));
  const primary=preferred||recent[0];
  const signatures=new Set(providers.map(p=>materialSignature(p.recipe)).filter(x=>x!==null));
  rows.push({...primary.recipe,id,favorite:false,providers,materialSource:primary.character,materialConflict:signatures.size>1});
 }
 return rows.sort((a,b)=>recipeGroup(a).localeCompare(recipeGroup(b),"en")||a.name.localeCompare(b.name,"en"));
}
// Keep meaningful game categories, while falling back to the equipment slot for
// summaries without an in-game category name (for example, Blizzard profiles).
function recipeGroup(r){
 if(r.profession&&r.profession!=="Enchanting")return clean(r.sourceCategory)||clean(r.category)||"Other";
 const source=clean(r.sourceCategory);
 const generic=/^(enchanting|enchantments?|enchant|unknown|other|classic|recipes?)$/i;
 if(source&&!generic.test(source)&&source.toLowerCase()!==String(r.category).toLowerCase())return source;
 const slot=clean(r.category)||"Other";
 const labels={"Two-handed weapon":"Two-Handed Weapon Enchants",Weapon:"Weapon Enchants",Bracer:"Bracer Enchants",Cloak:"Cloak Enchants",Gloves:"Glove Enchants",Chest:"Chest Enchants",Boots:"Boot Enchants",Shield:"Shield Enchants",Shoulders:"Shoulder Enchants",Head:"Head Enchants",Legs:"Leg Enchants",Ring:"Ring Enchants",Waist:"Waist Enchants","Rods & tools":"Rods & Tools"};
 return labels[slot]||slot;
}
function groupRecipes(recipes){
 const groups=new Map();
 for(const r of recipes){const label=recipeGroup(r);if(!groups.has(label))groups.set(label,[]);groups.get(label).push(r);}
 return [...groups].map(([label,recipes])=>({label,recipes}));
}
function filterRecipes(recipes,query,isFavorite,onlyFavorite){
 const q=String(query||"").trim().toLowerCase();
 return recipes.filter(r=>(!onlyFavorite||isFavorite(r))&&(!q||[r.name,r.category,recipeGroup(r),r.description,...(r.providers||[]).map(p=>p.character),...(r.reagents||[]).flatMap(x=>[x.name,...(x.alternatives||[])])].some(x=>String(x??"").toLowerCase().includes(q))));
}
// Wowhead's documented links resolve the version-specific icons and tooltip.
function wowheadReference(kind,id){
 const value=String(id??"");
 if(!["item","spell"].includes(kind)||!/^\d+$/.test(value)||!Number.isSafeInteger(Number(value))||Number(value)<=0)return null;
 return {url:"https://www.wowhead.com/forever/"+kind+"="+value,query:kind+"="+value+"&domain=forever"};
}
// Verified Wowhead icon names for the published Forever recipes and reagents.
// The CDN image does not depend on the tooltip script discovering dynamic DOM nodes.
const wowheadIcons={
 spell:{4036:"trade_engineering",7411:"trade_engraving",2259:"trade_alchemy",2018:"trade_blacksmithing",2108:"trade_leatherworking",3908:"trade_tailoring",2550:"inv_misc_food_15",1245320:"inv_elemental_mote_mana",7421:"inv_staff_goldfeathered_01",7428:"spell_holy_greaterheal",7418:"spell_holy_greaterheal",1245321:"inv_weapon_shortblade_09"},
 item:{10940:"inv_enchant_duststrange",6217:"inv_misc_flute_01",247786:"inv_elemental_mote_mana",10938:"inv_enchant_essencemagicsmall",4470:"inv_tradeskillitem_01"}
};
const knownItemNames={4470:"Simple Wood"};
function wowheadIconURL(icon,large=false){
 if(typeof icon!=="string"||! /^(?:[a-z0-9_]+)$/i.test(icon))return null;
 return "https://wow.zamimg.com/images/wow/icons/"+(large?"large":"medium")+"/"+icon.toLowerCase()+".jpg";
}
const wowheadIconCache=new Map();
async function wowheadIcon(kind,id,fetcher=globalThis.fetch){
 const reference=wowheadReference(kind,id);
 if(!reference)return null;
 const known=wowheadIcons[kind]?.[String(id)];
 if(known)return {icon:known,name:kind==="item"?knownItemNames[String(id)]:undefined};
 const key=kind+":"+id;
 if(!wowheadIconCache.has(key)){
  // Newly learned spells/items: ask the Forever tooltip service for metadata.
  // Some browser/network configurations may block cross-origin access; the
  // official tooltip embed and symbolic icon remain as independent fallbacks.
  wowheadIconCache.set(key,(async()=>{
   try{
    const response=await fetcher("https://nether.wowhead.com/forever/tooltip/"+kind+"/"+id,{mode:"cors",credentials:"omit"});
    if(!response.ok)return null;
    const metadata=await response.json();
    if(!wowheadIconURL(metadata?.icon))return null;
    return {icon:metadata.icon,name:typeof metadata.name==="string"?clean(metadata.name):undefined};
   }catch{return null;}
  })());
 }
 return wowheadIconCache.get(key);
}
if(typeof module!=="undefined")module.exports={validateSnapshot,normalizeGuild,normalizeCatalog,professions,memberKey,mergeRecipes,slotFor,recipeGroup,groupRecipes,filterRecipes,wowheadReference,wowheadIconURL,wowheadIcon};
if(typeof document!=="undefined"){
let data=base,failed=false,selected=null,qty=1,onlyFav=false,missingOnly=false,favs={},selectedMember="",activeProfession="Enchanting",catalogues={};
const terms=()=>professions[activeProfession];
const crafterLabel=n=>n===1?terms().singular:terms().plural;
const collapsed=new Set();
let toastTimer;
const voteAPI="https://team-numen-votes.nyktiqt.workers.dev";
let voteClient=null, voteCounts=Object.create(null), votesReady=false, voteLoading=false, wantOnly=false, showHidden=false;
const votePending=new Set();
const voteKey=r=>NumenVoting.key(r.profession,r.id);
const voteInfo=r=>voteCounts[voteKey(r)]||{count:0,voted:false};
function votingStatus(){
 const toolbar=$("voting-toolbar"), wanted=$("wanted-filter"), hidden=$("hidden-filter");
 const hiddenCount=(data.missingRecipes||[]).filter(r=>r.availability==="hidden").length;
 hidden.hidden=!hiddenCount;
 hidden.textContent=showHidden?"Hide excluded":"Show hidden ("+hiddenCount+")";
 hidden.setAttribute("aria-pressed",String(showHidden));
 toolbar.hidden=!missingOnly;
 wanted.disabled=!votesReady;
 wanted.setAttribute("aria-pressed",String(wantOnly));
 $("voting-status").textContent=voteLoading?"Loading votes…":votesReady?"One vote per browser & recipe.":"Voting unavailable.";
 $("vote-retry").hidden=votesReady||voteLoading;
}
async function refreshVotes(){
 if(voteLoading||votePending.size)return;
 voteLoading=true;votingStatus();
 try{
  voteClient ||= NumenVoting.client(voteAPI,{storage:localStorage,crypto:globalThis.crypto});
  voteCounts=await voteClient.read();votesReady=true;
 }catch{votesReady=false;wantOnly=false;}
 finally{voteLoading=false;if(missingOnly)render();else votingStatus();}
}
async function toggleVote(r){
 if(r.availability==="hidden"||!votesReady||voteLoading||votePending.has(voteKey(r)))return;
 const k=voteKey(r), prior=voteInfo(r);
 votePending.add(k);renderList();
 try{voteCounts[k]=await voteClient.set(r.profession,r.id,!prior.voted);}
 catch(e){toast(e.message||"Vote could not be saved.");}
 finally{
  votePending.delete(k);
  if(missingOnly){renderList();renderDetails();for(const b of $("recipe-list").querySelectorAll(".vote-button"))if(b.dataset.voteKey===k){b.focus({preventScroll:true});break;}}
 }
}
function makeVoteButton(r){
 const info=voteInfo(r), k=voteKey(r);
 const b=button("↑ "+(votesReady?info.count:"–"),()=>toggleVote(r),"vote-button");
 b.dataset.voteKey=k;
 b.disabled=!votesReady||voteLoading||votePending.has(k);
 b.setAttribute("aria-label",(info.voted?"Withdraw vote for ":"Vote for ")+r.name+" ("+info.count+")");
 b.setAttribute("aria-pressed",String(info.voted));
 b.title=info.voted?"Withdraw your vote":"I want this recipe";
 return b;
}
function loadJSON(k){try{return JSON.parse(localStorage.getItem(k)||"null")}catch{return null;}}
function saveJSON(k,v){try{localStorage.setItem(k,JSON.stringify(v));return true;}catch{return false;}}
function toast(message){$("toast").textContent=message;$("toast").classList.add("show");clearTimeout(toastTimer);toastTimer=setTimeout(()=>$("toast").classList.remove("show"),2500);}
function text(tag,value,className){const el=document.createElement(tag);el.textContent=value??"";if(className)el.className=className;return el;}
function button(value,handler,className="button"){const el=text("button",value,className);el.type="button";el.addEventListener("click",handler);return el;}
function glyph(category){if(category==="material")return ["◇","material"];if(/weapon|shield|rod/i.test(category))return ["✦","weapon"];if(/cloak|chest|bracer|glove|boot|head|leg|shoulder|waist/i.test(category))return ["✧","cloth"];return ["◇","arcane"];}
function tile(category,large=false){const [g,s]=glyph(category);const el=text("span",g,"tile"+(large?" large":""));el.dataset.style=s;el.setAttribute("aria-hidden","true");return el;}
// Render actual CDN image elements independently of the tooltip script.
function attachWowheadImage(wrap,icon,large){
 const src=wowheadIconURL(icon,large);if(!src)return;
 const img=document.createElement("img");
 img.className="wowhead-direct-icon"+(large?" large":"");
 img.alt="";img.width=large?54:34;img.height=large?54:34;
 img.hidden=true;img.decoding="async";img.referrerPolicy="no-referrer";
 img.addEventListener("load",()=>{img.hidden=false;});
 img.addEventListener("error",()=>{img.hidden=true;});
 // Append first: cached images may load before a later DOM insertion.
 wrap.append(img);img.src=src;
}
function wowheadEntity(kind,id,name,category,large=false){
 const wrap=text("span","","wowhead-entity"+(large?" wowhead-recipe":" wowhead-material"));
 const fallback=tile(category,large);fallback.classList.add("icon-fallback");wrap.append(fallback);
 const reference=wowheadReference(kind,id);
 const unresolved=kind==="item"&&/^Item #\d+$/.test(name);
 const label=text(reference?"a":"span",unresolved?(knownItemNames[String(id)]||name):name,"wowhead-link"+(large?" recipe-title":" material-name"));
 if(reference){
  label.href=reference.url;label.target="_blank";label.rel="noopener";
  label.setAttribute("data-wowhead",reference.query);
  label.setAttribute("data-wh-icon-size",large?"large":"medium");
  if(unresolved)label.setAttribute("data-wh-rename-link","true");
  const known=wowheadIcons[kind]?.[String(id)];
  if(known)attachWowheadImage(wrap,known,large);
  else wowheadIcon(kind,id).then(meta=>{
   if(!meta)return;
   attachWowheadImage(wrap,meta.icon,large);
   if(unresolved&&meta.name)label.textContent=meta.name;
  });
 }
 wrap.append(label);
 return {wrap,label};
}
function refreshWowhead(){
 try{
  if(typeof globalThis.WH?.Tooltips?.refreshLinks==="function")globalThis.WH.Tooltips.refreshLinks();
  else if(typeof globalThis.$WowheadPower?.refreshLinks==="function")globalThis.$WowheadPower.refreshLinks();
 }catch{} // A third-party service must never break the catalog.
}
$("wowhead-tooltips")?.addEventListener("load",refreshWowhead);
function starKey(id){return (activeProfession==="Enchanting"?"recipe::":activeProfession.toLowerCase()+"::recipe::")+id;}
function isFav(r){return Object.hasOwn(favs,starKey(r.id))?favs[starKey(r.id)]===true:r.favorite===true;}
function toggleFav(r){favs[starKey(r.id)]=!isFav(r);saveJSON(favKey,favs);render();}
const exportDateFormat=new Intl.DateTimeFormat("en-GB",{timeZone:"Europe/Vienna",year:"numeric",month:"short",day:"2-digit",hour:"2-digit",minute:"2-digit",hourCycle:"h23",timeZoneName:"short"});
function status(){
 const stamp=$("last-update-time"),placeholder=$("last-update-status");
 const timestamp=data.sync?.syncedAt||data.exportedAt;
 stamp.hidden=!timestamp;placeholder.hidden=!!timestamp;
 const source=$("sync-source");
 source.textContent=data.sync?" · Blizzard API sync":timestamp?" · Manual export":"";
 const syncNote=$("sync-note");
 const notices=[];
 if(data.sync?.unavailableProfiles)notices.push(data.sync.unavailableProfiles+" profiles unavailable");
 if(data.sync?.incompleteProfiles)notices.push(data.sync.incompleteProfiles+" incomplete profiles");
 if(data.sync?.unmappedRecipeIds)notices.push(data.sync.unmappedRecipeIds+" unmapped recipe IDs");
 if(!missingOnly&&data.sync?.unknownMaterialLists)notices.push(data.sync.unknownMaterialLists+" unknown material lists");
 if(missingOnly&&data.sync?.missingUnmappedRecipeIds)notices.push(data.sync.missingUnmappedRecipeIds+" unmapped static recipe IDs");
 if(missingOnly&&data.sync?.missingUnknownMaterialLists)notices.push(data.sync.missingUnknownMaterialLists+" unknown material lists");
 syncNote.textContent=notices.length?" · "+notices.join(" · "):"";
 if(timestamp){
  stamp.setAttribute("datetime",timestamp);
  stamp.textContent=exportDateFormat.format(new Date(timestamp));
 }else{
  placeholder.textContent=failed?"Unavailable":"Not yet exported";
 }
 const member=data.characters.find(c=>c.key===selectedMember);
 const allRecipeCount=mergeRecipes(data.characters).length;
 const visibleCount=missingOnly?visibleRecipes().length:0;
 $("guild-summary").textContent=missingOnly?visibleCount+" missing "+(visibleCount===1?"recipe":"recipes"):data.characters.length+" "+crafterLabel(data.characters.length)+" · "+allRecipeCount+" "+(allRecipeCount===1?"recipe":"recipes");
 const missingFilter=$("missing-filter");
 missingFilter.disabled=data.missingRecipes===null;
 missingFilter.setAttribute("aria-pressed",String(missingOnly));
 missingFilter.title=data.missingRecipes===null?"Missing recipe catalogue unavailable":missingOnly?"Show known recipes":"Show guild-wide missing recipes";
 $("character-filter").disabled=missingOnly;
 $("skill-strip").hidden=!member;
 if(member){
  $("skill-label").textContent=activeProfession+" "+member.skill+" / "+member.maxSkill;
  const p=member.maxSkill>0?Math.min(100,member.skill/member.maxSkill*100):0;
  $("skill-bar").style.width=p+"%";const bar=$("skill-bar").parentElement;bar.setAttribute("aria-valuemax",member.maxSkill||100);bar.setAttribute("aria-valuenow",member.skill);
 }
 votingStatus();
 const fav=$("favorites-filter");fav.textContent=onlyFav?"★":"☆";fav.title=onlyFav?"Show all recipes":"Show favorites only";fav.setAttribute("aria-label",fav.title);fav.setAttribute("aria-pressed",String(onlyFav));
}
function visibleRecipes(){return missingOnly?(data.missingRecipes||[]).filter(r=>r.availability!=="hidden"||showHidden&&!wantOnly):data.recipes;}
function filtered(){const rs=filterRecipes(visibleRecipes(),$("search").value,isFav,onlyFav);return missingOnly&&wantOnly?NumenVoting.rankWanted(rs,voteCounts):rs;}
function selectRecipe(r){
 selected=r.id;qty=1;
 for(const el of $("recipe-list").querySelectorAll(".recipe")){const active=el.dataset.recipeId===selected;el.classList.toggle("active",active);el.setAttribute("aria-pressed",String(active));}
 renderDetails();
 if(matchMedia("(max-width:680px)").matches)$("details").scrollIntoView({block:"start",behavior:"smooth"});
}
function renderList(){
 const rs=filtered();if(!rs.some(r=>r.id===selected)){selected=rs[0]?.id??null;qty=1;}
 const list=$("recipe-list");list.replaceChildren();
 if(!rs.length){list.append(text("p",missingOnly&&wantOnly?"No requested recipes match.":failed?"Could not load recipes.":visibleRecipes().length?(onlyFav?"No matching favorites.":"No matching recipes."):(missingOnly?"No missing recipes found.":"No recipes published yet."),"empty-list"));return;}
 (missingOnly&&wantOnly?[{label:"Most wanted",recipes:rs}]:groupRecipes(rs)).forEach(({label,recipes},i)=>{
  const group=text("section","","recipe-group");
  const items=text("div","","group-items");items.id="recipe-group-"+i;items.setAttribute("role","list");
  const arrow=text("span",collapsed.has(label)?"+":"−","chevron");arrow.setAttribute("aria-hidden","true");
  const header=button("",()=>{
   if(collapsed.has(label))collapsed.delete(label);else collapsed.add(label);
   const expanded=!collapsed.has(label);items.hidden=!expanded;header.setAttribute("aria-expanded",String(expanded));arrow.textContent=expanded?"−":"+";
  },"group-header");
  header.append(text("span",label),arrow);header.setAttribute("aria-expanded",String(!collapsed.has(label)));header.setAttribute("aria-controls",items.id);items.hidden=collapsed.has(label);
  for(const r of recipes){
   const row=document.createElement("div");row.setAttribute("role","listitem");
   const b=button("",()=>selectRecipe(r),"recipe"+(r.missing?" missing":"")+(r.id===selected?" active":""));b.dataset.recipeId=r.id;b.setAttribute("aria-pressed",String(r.id===selected));
   const star=text("span",isFav(r)?"★":"","favorite-mark");star.setAttribute("aria-hidden","true");
   const providerCount=text("span",String(r.providers.length),"provider-count");providerCount.setAttribute("aria-label",r.providers.length+" "+crafterLabel(r.providers.length));
   b.append(text("span",r.name,"recipe-name"),providerCount,star);row.append(b);if(r.missing&&r.availability!=="hidden"){row.className="vote-row";row.append(makeVoteButton(r));}else if(r.availability==="hidden"){b.className+=" unavailable";b.title="Hidden by recipe availability rules";}items.append(row);
  }
  group.append(header,items);list.append(group);
 });
}
const boundedQty=v=>Math.max(1,Math.min(999,Math.round(Number(v)||1)));
async function copyValue(v){try{await navigator.clipboard.writeText(v);toast("Copied to clipboard.");}catch{const t=document.createElement("textarea");t.value=v;document.body.append(t);t.select();try{if(!document.execCommand("copy"))throw Error();toast("Copied to clipboard.");}catch{toast("Copy failed.");}t.remove();}}
function renderDetails(){
 const r=visibleRecipes().find(x=>x.id===selected),box=$("details");box.replaceChildren();
 if(!r){
  const empty=text("div","","empty-detail");
  empty.append(text("span","✧","empty-icon"),text("h2",failed?"Catalog unavailable":visibleRecipes().length?"Select a recipe":missingOnly?"No missing recipes found":"No recipes published yet"));
  box.append(empty);return;
 }
 const top=text("div","","details-top");
 const recipe=wowheadEntity("spell",r.id,r.name,r.category,true);

 const info=text("h2","","recipe-heading");info.append(recipe.wrap);
 const star=button(isFav(r)?"★":"☆",()=>toggleFav(r),"fav-button");star.setAttribute("aria-label",isFav(r)?"Remove from favorites":"Add to favorites");
 star.setAttribute("aria-pressed",String(isFav(r)));top.append(info,star);box.append(top);
 if(r.description)box.append(text("p",r.description,"detail-description"));
 box.append(text("div","","detail-divider"));
 const available=text("section","","available-from");
 const availableHeader=text("div","","detail-heading");availableHeader.append(text("h3","Available from"),text("small",r.providers.length+" "+crafterLabel(r.providers.length)));available.append(availableHeader);
 const providers=text("div","","providers");
 for(const p of r.providers){
  const row=text("div","","provider-row");
  const name=button(p.character,()=>changeMember(p.key),"provider-name");
  name.setAttribute("aria-label","Show recipes by "+p.character);
  const meta=text("span",p.skill+" / "+p.maxSkill+" · "+(p.source==="Blizzard API"?"API · ":"")+exportDateFormat.format(new Date(p.exportedAt)),"provider-meta");
  row.append(name,meta);providers.append(row);
 }
 if(r.missing){
  const limited=(data.sync?.unavailableProfiles||0)+(data.sync?.incompleteProfiles||0);
  providers.append(text("p",limited?"No known crafter among accessible guild profiles. Some profiles are unavailable or incomplete.":"No known crafter in current guild profiles.","recipe-sub missing-notice"));
  providers.append(text("p",r.availability==="hidden"?"Excluded by availability rules. Not open for voting.":r.availability==="available"?"Listed as available by source data or manual correction; verify in-game.":"Listed by Blizzard's recipe catalog; in-game obtainability is not verified.","recipe-sub"));
 }
 available.append(providers);box.append(available);
 if(r.materialConflict)box.append(text("p","Material quantities differ between exports. Showing "+r.materialSource+"’s snapshot.","recipe-sub conflict-note"));
 const mh=text("div","","detail-heading");mh.append(text("h3","Reagents"),text("small",qty===1?"Per craft":"For "+qty+" crafts"));box.append(mh);
 const materials=text("div","","materials"),displayedMaterials=[];
 if(r.reagents===null)materials.append(text("p","Reagent information unavailable.","recipe-sub"));else if(!r.reagents.length)materials.append(text("p","No basic reagents listed.","recipe-sub"));
 else for(const m of r.reagents){
  const row=text("div","","material");
  const {wrap,label}=wowheadEntity("item",m.id,m.name,"material");
  const labelBlock=text("div","","material-label");labelBlock.append(wrap);
  if(m.alternatives?.length)labelBlock.append(text("small","Alternatives: "+m.alternatives.join(", "),"alt"));
  displayedMaterials.push({material:m,label});row.append(labelBlock,text("strong","×"+(m.quantity*qty)));materials.append(row);
 }
 box.append(materials);

 const controls=text("div","","detail-controls"),qrow=text("div","","qty-row"),label=text("label","Crafts");label.htmlFor="craft-qty";
 const stepper=text("div","","stepper");const input=document.createElement("input");input.id="craft-qty";input.type="number";input.min=1;input.max=999;input.value=qty;
 input.addEventListener("change",()=>{qty=boundedQty(input.value);renderDetails();$("craft-qty")?.focus();});
 const minus=button("−",()=>{qty=boundedQty(qty-1);renderDetails();});minus.setAttribute("aria-label","Decrease number of crafts");
 const plus=button("+",()=>{qty=boundedQty(qty+1);renderDetails();});plus.setAttribute("aria-label","Increase number of crafts");stepper.append(minus,input,plus);qrow.append(label,stepper);
 const copyMats=button("Copy materials",()=>copyValue(displayedMaterials.map(({material:m,label})=>m.quantity*qty+" × "+(label.textContent.trim()||m.name)).join("\n")));copyMats.disabled=!r.reagents?.length;
 controls.append(qrow,copyMats);box.append(controls);refreshWowhead();
}
function render(){status();renderList();renderDetails();}
function changeMember(key){
 if(missingOnly)return;
 selectedMember=data.characters.some(c=>c.key===key)?key:"";
 $("character-filter").value=selectedMember;
 data={...data,recipes:mergeRecipes(data.characters,selectedMember)};
 collapsed.clear();qty=1;render();
}
function populateMembers(){
 const select=$("character-filter");
 select.replaceChildren();
 const all=text("option","All "+terms().plural);all.value="";select.append(all);
 for(const c of data.characters){const opt=text("option",c.character+" · "+c.skill+"/"+c.maxSkill);opt.value=c.key;select.append(opt);}
 select.value=selectedMember;
}
function changeProfession(profession){
 if(!Object.hasOwn(catalogues,profession))return;
 activeProfession=profession;selectedMember="";selected=null;qty=1;onlyFav=false;missingOnly=false;wantOnly=false;showHidden=false;collapsed.clear();
 $("search").value="";
 const guild=catalogues[profession];
 data={...guild,recipes:mergeRecipes(guild.characters)};
 for(const p of professionNames){
  const button=$(p.toLowerCase()+"-tab");
  button.disabled=!Object.hasOwn(catalogues,p);
  button.setAttribute("aria-pressed",String(p===profession));
 }
 const ref=wowheadReference("spell",terms().spell);
 const title=$("profession-link");title.textContent=profession;title.href=ref.url;title.setAttribute("data-wowhead",ref.query);
 $("profession-icon").src=wowheadIconURL(terms().icon);
 $("profession-icon").alt="";
 $("character-label").textContent=terms().singular[0].toUpperCase()+terms().singular.slice(1);
 $("skill-bar").parentElement.setAttribute("aria-label",profession+" skill");
 $("workspace").setAttribute("aria-label",profession+" recipes");
 document.title=profession+" · Team nuMen";
 populateMembers();render();
}
// Shareable profession URLs without server-side routing (GitHub Pages).
// Only known, available professions are accepted. Unknown fragments fall back
// to Enchanting, and hashchange also handles browser back/forward navigation.
function professionFromURL(){
 const slug=window.location.hash.slice(1).toLowerCase();
 const requested=professionNames.find(p=>p.toLowerCase()===slug);
 return requested&&Object.hasOwn(catalogues,requested)?requested:"Enchanting";
}
function selectProfessionFromURL(){
 const p=professionFromURL();
 if(p!==activeProfession)changeProfession(p);
}
window.addEventListener("hashchange",selectProfessionFromURL);
for(const p of professionNames)$(p.toLowerCase()+"-tab").addEventListener("click",()=>{
 if(!Object.hasOwn(catalogues,p))return;
 if(activeProfession!==p)changeProfession(p);
 const hash="#"+p.toLowerCase();
 if(window.location.hash!==hash)window.location.hash=hash;
});
$("character-filter").addEventListener("change",()=>changeMember($("character-filter").value));
$("favorites-filter").addEventListener("click",()=>{onlyFav=!onlyFav;collapsed.clear();render();});
$("missing-filter").addEventListener("click",()=>{
 if(data.missingRecipes===null)return;
 missingOnly=!missingOnly;selectedMember="";selected=null;qty=1;onlyFav=false;wantOnly=false;showHidden=false;collapsed.clear();
 $("search").value="";
 $("character-filter").value="";
 data={...data,recipes:mergeRecipes(data.characters)};
 render();
 if(missingOnly)refreshVotes();
});
$("wanted-filter").addEventListener("click",()=>{if(!missingOnly||!votesReady)return;wantOnly=!wantOnly;showHidden=false;collapsed.clear();render();});
$("hidden-filter").addEventListener("click",()=>{if(!missingOnly)return;showHidden=!showHidden;wantOnly=false;collapsed.clear();render();});
$("vote-retry").addEventListener("click",refreshVotes);
$("search").addEventListener("input",()=>{collapsed.clear();renderList();renderDetails();});
async function init(){
 favs=Object.assign(Object.create(null),loadJSON(favKey)||{});
 // Deliberately ignore any old imported local snapshot; only visitor favorites are local.
 try{
  const response=await fetch("./data/catalog.json",{cache:"no-cache"});
  if(!response.ok)throw new Error("Snapshot unavailable");
  catalogues=normalizeCatalog(await response.json());
  changeProfession(professionFromURL());
 }catch{failed=true;}
 render();
}
init();
}
