"use strict";
const {test} = require("node:test");
const assert = require("node:assert/strict");
const {readEnchanting,compareRecipes,compareMaterials,probe,tokenFor} = require("../scripts/blizzard-probe.js");

const ench = tiers => ({primaries:[{profession:{id:333,name:"Enchanting"},tiers}],secondaries:[]});
const recipe = (id,name) => ({id,name});
const tier = known_recipes => ({skill_points:300,max_skill_points:300,known_recipes});

test("extracts a tier and deduplicates API recipe IDs without assuming spell IDs", () => {
 const data = readEnchanting(ench([tier([recipe(1,"A"),recipe(2,{en_US:"B"})]),tier([recipe(1,"A")])]));
 assert.equal(data.skill,300);
 assert.equal(data.recipes.length,2);
 assert.equal(data.missingLists,0);
});
test("handles flat profession records", () => {
 const data = readEnchanting({primaries:[{profession:{name:"Enchanting"},...tier([recipe(3,"X")])}]});
 assert.equal(data.recipes.length,1);
});
test("missing arrays are unknown, not empty", () => {
 assert.equal(readEnchanting(ench([tier(undefined)])).missingLists,1);
 assert.equal(readEnchanting(ench([tier([])])).missingLists,0);
});
test("rejects malformed or absent profession responses", () => {
 assert.throws(()=>readEnchanting({}),/unexpected shape/);
 assert.throws(()=>readEnchanting({primaries:[]}),/not uniquely identified/);
 assert.throws(()=>readEnchanting(ench([tier([recipe(1,"A")]),tier([recipe(1,"B")])])),/Conflicting names/);
});
test("diagnostic name matching is not a recipe-to-spell map", () => {
 const r=compareRecipes([recipe(1,"Enchant A"),recipe(2,"Only API")],[recipe(7411,"enchant a"),recipe(4,"Only addon")]);
 assert.equal(r.stats.nameMatches,1); assert.equal(r.stats.equalNumericIdsAmongNamePairs,0);
 assert.equal(r.stats.apiOnlyNames,1); assert.equal(r.stats.addonOnlyNames,1);
});
test("ambiguous same-name recipes are not paired", () => {
 const r=compareRecipes([recipe(1,"A"),recipe(2,"A")],[recipe(3,"A")]);
 assert.equal(r.stats.nameMatches,0); assert.equal(r.stats.ambiguousNames,1);
});
test("material metadata comparison treats missing data as unknown", () => {
 const a={reagents:[{id:10940,quantity:2}]};
 assert.equal(compareMaterials({reagents:[{reagent:{id:10940},quantity:2}]},a),"match");
 assert.equal(compareMaterials({reagents:[{reagent:{id:10940},quantity:3}]},a),"different");
 assert.equal(compareMaterials({},a),"unknown");
});
test("read-only probe uses the EU Forever profile and static detail endpoints", async () => {
 const requests=[];
 const fetcher=async (url,options)=>{
   requests.push({url:String(url),options});
   const u=String(url);
   if(u==="https://oauth.battle.net/token")return Response.json({access_token:"synthetic-token"});
   if(u.includes("/professions?"))return Response.json(ench([tier([recipe(12,"A")])]));
   if(u.includes("/recipe/12?"))return Response.json({reagents:[{reagent:{id:10940},quantity:1}]});
   throw Error("Unexpected route");
 };
 const addon={character:"Pepper Fran",profession:"Enchanting",recipes:[{id:5678,name:"A",reagents:[{id:10940,quantity:1}]}]};
 const r=await probe({clientId:"example-id",secret:"example-secret",addon,fetcher});
 assert.equal(r.complete,true);
 assert.equal(r.stats["Sample material lists matching addon"],1);
 assert.equal(requests.length,3);
 assert.equal(requests[0].options.method,"POST");
 assert.match(requests[1].url,/pepper-fran\/professions\?namespace=profile-forever-eu&locale=en_US/);
 assert.match(requests[2].url,/recipe\/12\?namespace=static-forever-eu&locale=en_US/);
 assert.ok(requests.every(x=>x.options.redirect==="error"));
 assert.ok(!JSON.stringify(r).includes("synthetic-token"));
});
test("credential errors avoid returning OAuth response bodies", async () => {
 await assert.rejects(tokenFor("example","example",async()=>new Response("secret-value",{status:401})),/OAuth token request: HTTP 401/);
 await assert.rejects(tokenFor("", "", async()=>{throw Error("unexpected network call")}),/Missing GitHub Actions secrets/);
});
