const test=require("node:test");
const assert=require("node:assert/strict");
const vm=require("node:vm");
const fs=require("node:fs");
const path=require("node:path");
const js=fs.readFileSync(path.join(__dirname,"..","app.js"),"utf8");
const html=fs.readFileSync(path.join(__dirname,"..","index.html"),"utf8");

// Minimal DOM harness for exercising the actual browser-side event handlers.
class Element {
 constructor(tag="div"){this.tagName=tag;this.children=[];this.dataset={};this.style={};this.attrs={};this.events={};this.value="";this.className="";this.textContent="";this.hidden=false;this.classList={toggle:(c,on)=>{let cs=new Set(this.className.split(/\s+/).filter(Boolean));if(on??!cs.has(c))cs.add(c);else cs.delete(c);this.className=[...cs].join(" ");},add:c=>this.classList.toggle(c,true),remove:c=>this.classList.toggle(c,false)};}
 append(...nodes){for(const node of nodes){node.parentElement=this;this.children.push(node);}}
 replaceChildren(...nodes){this.children=[];this.append(...nodes);}
 setAttribute(key,v){this.attrs[key]=String(v);}
 addEventListener(event,fn){this.events[event]=fn;}
 querySelectorAll(selector){const result=[];for(const c of this.children){if(selector.startsWith(".")&&c.className.split(/\s+/).includes(selector.slice(1)))result.push(c);result.push(...c.querySelectorAll(selector));}return result;}
 click(){this.events.click?.();}
 focus(){}
 scrollIntoView(){}
}
function allText(e){return [e.textContent,...e.children.map(allText)].join(" ");}
async function boot(snapshot,metadata={}){
 const elements=Object.fromEntries([...html.matchAll(/\bid="([^"]+)"/g)].map(m=>[m[1],new Element()]));
 elements["skill-bar"].parentElement=new Element();
 const stored=new Map();
 let refreshes=0;const requests=[];
 const sandbox={WH:{Tooltips:{refreshLinks:()=>{refreshes++;}}},document:{getElementById:id=>elements[id]??null,createElement:tag=>new Element(tag),body:new Element("body")},localStorage:{getItem:k=>stored.get(k),setItem:(k,v)=>stored.set(k,v)},fetch:async url=>{requests.push(url);return {ok:true,json:async()=>url.startsWith('./')?snapshot:metadata[url]??{}}},matchMedia:()=>({matches:false}),navigator:{clipboard:{writeText:async()=>{}}},setTimeout,clearTimeout,console};
 vm.runInNewContext(js,sandbox);
 await new Promise(resolve=>setImmediate(resolve));elements.refreshCount=()=>refreshes;elements.requests=requests;return elements;
}

const {validateSnapshot,normalizeGuild,mergeRecipes,filterRecipes,wowheadIconURL,wowheadReference}=require("../app.js");
// Synthetic test snapshots exercise the UI without depending on live guild data.
const actual={schema:1,character:"Fixture Alpha",region:"EU",profession:"Enchanting",source:"WoW Forever addon",exportedAt:"2026-12-30T08:01:07Z",skill:42,maxSkill:75,recipes:[
 {id:1245320,name:"Dust to Motes",category:"Reagents",description:"Fixture recipe",reagents:[{id:10940,name:"Strange Dust",quantity:1}]},
 {id:7421,name:"Runed Copper Rod",category:"Rods",description:"Fixture recipe",reagents:[{id:6217,name:"Copper Rod",quantity:1}]},
 {id:7418,name:"Enchant Bracer - Inferior Stamina",category:"Bracer Enchants",description:"Fixture recipe",reagents:[{id:247786,name:"Mote of Magic",quantity:1}]}
]};
const one=actual.recipes[0];
function testChar(name,recipes,exportedAt="2026-12-30T09:00:00Z"){
 return {...actual,character:name,skill:50,maxSkill:75,exportedAt,recipes};
}
function guild(...characters){return {schema:1,characters};}
const other=testChar("Test Character",[one,{id:333333,name:"Test Enchant - Unique",category:"Other",description:"",reagents:[{id:10940,name:"Strange Dust",quantity:2}]}]);
test("normalization preserves exactly the supplied characters and recipes",()=>{
 const data=normalizeGuild(guild(actual));
 assert.equal(data.characters.length,1);
 assert.equal(mergeRecipes(data.characters).length,actual.recipes.length);
 assert.equal(data.characters[0].character,"Fixture Alpha");
});
test("duplicate spell IDs merge and retain every learned provider",()=>{
 const model=normalizeGuild(guild(actual,other)),rows=mergeRecipes(model.characters);
 assert.equal(rows.length,actual.recipes.length+1);
 const shared=rows.find(x=>x.id===String(one.id));
 assert.deepEqual(shared.providers.map(p=>p.character),["Fixture Alpha","Test Character"]);
 assert.equal(shared.materialSource,"Test Character");
 const subset=mergeRecipes(model.characters,model.characters.find(c=>c.character==="Test Character").key);
 assert.equal(subset.length,2);
 assert.equal(subset.find(x=>x.id===String(one.id)).providers.length,2);
 assert.equal(mergeRecipes(model.characters,"invalid").length,0);
});
test("per-character filter uses that member's reagents and disagreement is explicit",()=>{
 const altered={...one,reagents:[{...one.reagents[0],quantity:8}]};
 const model=normalizeGuild(guild(actual,testChar("Test Character",[altered])));
 const row=mergeRecipes(model.characters).find(r=>r.id===String(one.id));
 assert.equal(row.materialConflict,true);
 assert.equal(row.reagents[0].quantity,8);
 const original=mergeRecipes(model.characters,model.characters[0].key).find(r=>r.id===String(one.id));
 assert.equal(original.reagents[0].quantity,one.reagents[0].quantity);
 assert.equal(original.materialSource,"Fixture Alpha");
});
test("known materials are preferred to missing schematics when comparing exports",()=>{
 const model=normalizeGuild(guild(actual,testChar("Test Character",[{...one,reagents:null}])));
 const row=mergeRecipes(model.characters).find(r=>r.id===String(one.id));
 assert.equal(row.materialSource,"Fixture Alpha");
 assert.equal(row.materialConflict,false);
 const filtered=mergeRecipes(model.characters,model.characters[1].key).find(r=>r.id===String(one.id));
 assert.equal(filtered.reagents,null);
});
test("search can find a member, recipe or reagent",()=>{
 const model=normalizeGuild(guild(actual,other)),rows=mergeRecipes(model.characters);
 assert.equal(filterRecipes(rows,"Test Character",()=>false,false).length,2);
 assert.ok(filterRecipes(rows,"Strange Dust",()=>false,false).length>=1);
 assert.ok(filterRecipes(rows,one.name,()=>false,false).some(x=>x.id===String(one.id)));
});
test("invalid identity, duplicate character, malformed IDs and quantity are rejected",()=>{
 assert.throws(()=>normalizeGuild(guild(actual,{...actual,character:"fixture alpha"})),/Duplicate character/);
 assert.throws(()=>validateSnapshot({...actual,character:"<script>"}),/character/);
 assert.throws(()=>validateSnapshot({...actual,profession:"Alchemy"}),/Unsupported profession/);
 assert.throws(()=>validateSnapshot({...actual,exportedAt:null}),/timestamp/);
 assert.throws(()=>validateSnapshot({...actual,recipes:[one,one]}),/duplicate/);
 assert.throws(()=>validateSnapshot({...actual,recipes:[{...one,id:"javascript:alert(1)"}]}),/recipe/);
 assert.throws(()=>validateSnapshot({...actual,recipes:[{...one,reagents:[{id:10940,name:"Dust",quantity:-1}]}]}),/material/);
 assert.equal(wowheadReference("item","javascript:alert(1)"),null);
 assert.equal(wowheadIconURL("../../evil"),null);
});
test("only whitelisted catalogue data is published by normalization",()=>{
 const c=validateSnapshot({...actual,privateExtra:"not public",recipes:[{...one,extra:"not public"}]});
 assert.equal(c.privateExtra,undefined);
 assert.equal(c.recipes[0].extra,undefined);
});
test("browser UI displays merged providers, per-character skill and search",async()=>{
 const ids=await boot(guild(actual,other));
 assert.match(ids["guild-summary"].textContent,/2 enchanters/);
 assert.equal(ids["skill-strip"].hidden,true);
 assert.equal(ids["recipe-list"].querySelectorAll(".recipe").length,actual.recipes.length+1);
 const shared=ids["recipe-list"].querySelectorAll(".recipe").find(r=>r.dataset.recipeId===String(one.id));
 shared.click();
 const providers=ids.details.querySelectorAll(".provider-name");
 assert.deepEqual(providers.map(p=>p.textContent),["Fixture Alpha","Test Character"]);
 providers[1].click();
 assert.equal(ids["skill-strip"].hidden,false);
 assert.equal(ids["skill-label"].textContent,"Enchanting 50 / 75");
 assert.equal(ids["recipe-list"].querySelectorAll(".recipe").length,2);
 ids["character-filter"].value="";ids["character-filter"].events.change();
 assert.equal(ids["skill-strip"].hidden,true);
 ids.search.value="Test Character";ids.search.events.input();
 assert.equal(ids["recipe-list"].querySelectorAll(".recipe").length,2);
});
test("browser displays footer timestamp and direct Wowhead recipe and material icons",async()=>{
 const ids=await boot(guild(actual));
 assert.match(ids["last-update-time"].textContent,/30 Dec 2026.*09:01/);
 const row=ids["recipe-list"].querySelectorAll(".recipe").find(r=>r.dataset.recipeId===String(one.id));
 row.click();
 const images=ids.details.querySelectorAll(".wowhead-direct-icon");
 assert.ok(images.length>=2);
 assert.match(images[0].src,/wow\.zamimg\.com/);
 assert.match(allText(ids.details),/Available from/);
});
test("public HTML contains no upload or login form",()=>{
 assert.doesNotMatch(html,/<form|type="file"|type="password"/i);
 assert.match(html,/character-filter/);
 assert.match(html,/Last update/);
});
test("API sync footer and provider source are explicit, with coverage caveats",async()=>{
 const sync={syncedAt:actual.exportedAt,unavailableProfiles:2,incompleteProfiles:1,unmappedRecipeIds:3,unknownMaterialLists:0,privateData:"not published"};
 const input={schema:1,characters:[{...actual,source:"Blizzard API"}],sync};
 const normalized=normalizeGuild(input);
 assert.equal(normalized.characters[0].source,"Blizzard API");
 assert.equal(normalized.sync.privateData,undefined);
 const ids=await boot(input);
 assert.match(ids["sync-source"].textContent,/Blizzard API sync/);
 assert.match(ids["sync-note"].textContent,/3 unmapped recipe IDs/);
});
const engineering={...actual,profession:"Engineering",source:"Blizzard API",skill:300,maxSkill:300,recipes:[
 {id:one.id,name:"Dense Dynamite",category:"Explosives",reagents:[{id:15992,name:"Dense Blasting Powder",quantity:2}]},
 {id:19788,name:"Dense Blasting Powder",category:"Components",reagents:[{id:12365,name:"Dense Stone",quantity:2}]}
]};
const multi=()=>({schema:2,guild:"Team nuMen",professions:[
 {profession:"Enchanting",characters:[actual,other]},
 {profession:"Engineering",characters:[engineering]}
]});
test("multi-profession catalogue isolates identical character and recipe IDs",()=>{
 const {normalizeCatalog}=require("../app.js");
 const catalog=normalizeCatalog(multi());
 assert.equal(catalog.Enchanting.characters.length,2);
 assert.equal(catalog.Engineering.characters.length,1);
 assert.equal(mergeRecipes(catalog.Engineering.characters)[0].category,"Components");
 assert.ok(mergeRecipes(catalog.Engineering.characters).every(r=>r.profession==="Engineering"));
 const input=multi();input.professions[1].characters=[actual];
 assert.throws(()=>normalizeCatalog(input),/does not match/);
 const dupe=multi();dupe.professions[1].profession="Enchanting";
 assert.throws(()=>normalizeCatalog(dupe),/duplicate profession/);
});
test("profession tabs switch recipes, character labels, skill and scoped favorites",async()=>{
 const ids=await boot(multi());
 assert.equal(ids["engineering-tab"].disabled,false);
 assert.equal(ids["enchanting-tab"].attrs["aria-pressed"],"true");
 const enchant=ids["recipe-list"].querySelectorAll(".recipe").find(r=>r.dataset.recipeId===String(one.id));
 enchant.click();ids.details.querySelectorAll(".fav-button")[0].click();
 ids.search.value="dust";ids.search.events.input();
 ids["engineering-tab"].click();
 assert.equal(ids["engineering-tab"].attrs["aria-pressed"],"true");
 assert.equal(ids["character-label"].textContent,"Engineer");
 assert.equal(ids["search"].value,"");
 assert.match(ids["guild-summary"].textContent,/1 engineer · 2 recipes/);
 assert.equal(ids["profession-link"].textContent,"Engineering");
 assert.equal(ids["character-filter"].children[0].textContent,"All engineers");
 const recipe=ids["recipe-list"].querySelectorAll(".recipe").find(r=>r.dataset.recipeId===String(one.id));
 recipe.click();
 assert.match(allText(ids.details),/Dense Dynamite/);
 assert.equal(ids.details.querySelectorAll(".fav-button")[0].textContent,"☆");
 ids["character-filter"].value=ids["character-filter"].children[1].value;ids["character-filter"].events.change();
 assert.equal(ids["skill-label"].textContent,"Engineering 300 / 300");
 ids["enchanting-tab"].click();
 assert.equal(ids["character-filter"].value,"");
 const returnRecipe=ids["recipe-list"].querySelectorAll(".recipe").find(r=>r.dataset.recipeId===String(one.id));
 returnRecipe.click();
 assert.equal(ids.details.querySelectorAll(".fav-button")[0].textContent,"★");
});
test("legacy manual catalogue disables Engineering instead of inventing records",async()=>{
 const ids=await boot(guild(actual));
 assert.equal(ids["engineering-tab"].disabled,true);
 assert.equal(ids["enchanting-tab"].attrs["aria-pressed"],"true");
});
test("guild recommendation configuration is validated and scoped by profession",()=>{
 const {normalizeRecommendations,recommendationIDs}=require("../app.js");
 const config={schema:1,professions:{Enchanting:[{id:one.id,name:one.name,privateField:"not published"}],Engineering:[{id:19788,name:"Dense Blasting Powder"}]}};
 const normalized=normalizeRecommendations(config);
 assert.deepEqual(normalized.Enchanting,[{id:one.id,name:one.name}]);
 assert.ok(recommendationIDs(normalized,"Enchanting").has(String(one.id)));
 assert.ok(!recommendationIDs(normalized,"Engineering").has(String(one.id)));
 assert.throws(()=>normalizeRecommendations({schema:1,professions:{Alchemy:[]}}),/Invalid recommendation profession/);
 assert.throws(()=>normalizeRecommendations({schema:1,professions:{Enchanting:[{id:one.id,name:one.name},{id:String(one.id),name:"Duplicate"}]}}),/duplicate guild recommendation/);
 assert.throws(()=>normalizeRecommendations({schema:1,professions:{Enchanting:[{id:0,name:"Invalid"}]}}),/Invalid or duplicate guild recommendation/);
});
test("guild filter is read-only, scoped, combines with private stars, and never creates unavailable recipes",async()=>{
 const input=multi();
 input.recommendations={schema:1,professions:{
  Enchanting:[{id:one.id,name:one.name},{id:999999,name:"Unavailable recipe"}],
  Engineering:[{id:19788,name:"Dense Blasting Powder"}]
 }};
 const ids=await boot(input);
 ids["guild-filter"].click();
 assert.equal(ids["guild-filter"].attrs["aria-pressed"],"true");
 let rows=ids["recipe-list"].querySelectorAll(".recipe");
 assert.equal(rows.length,1);
 assert.equal(rows[0].dataset.recipeId,String(one.id));
 assert.equal(rows[0].querySelectorAll(".guild-mark")[0].textContent,"◆");
 assert.match(allText(ids.details),/Guild recommended/);
 assert.equal(ids.details.querySelectorAll(".fav-button")[0].textContent,"☆");
 ids.details.querySelectorAll(".fav-button")[0].click();
 assert.equal(ids.details.querySelectorAll(".fav-button")[0].textContent,"★");
 ids["favorites-filter"].click();
 assert.equal(ids["recipe-list"].querySelectorAll(".recipe").length,1);
 ids.details.querySelectorAll(".fav-button")[0].click();
 assert.equal(ids["recipe-list"].querySelectorAll(".recipe").length,0);
 ids["favorites-filter"].click();
 assert.equal(ids["recipe-list"].querySelectorAll(".recipe").length,1);
 ids["engineering-tab"].click();
 assert.equal(ids["guild-filter"].attrs["aria-pressed"],"false");
 rows=ids["recipe-list"].querySelectorAll(".recipe");
 assert.equal(rows.find(r=>r.dataset.recipeId===String(one.id)).querySelectorAll(".guild-mark")[0].textContent,"");
 ids["guild-filter"].click();
 assert.equal(ids["recipe-list"].querySelectorAll(".recipe")[0].dataset.recipeId,"19788");
});
test("old catalogue without recommendations is still usable",async()=>{
 const ids=await boot(guild(actual));
 ids["guild-filter"].click();
 assert.match(allText(ids["recipe-list"]),/No matching guild recommendations/);
});
