"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const os=require("node:os");
const {readExports,readExclusions,reconcileExclusions,build}=require("../scripts/build");
const {persistExclusions}=require("../scripts/persist-exclusions");
const {normalizeCatalog}=require("../app.js");
const root=path.join(__dirname,"..");
test("production build outputs only approved static files and no retired addon",()=>{
 const temp=fs.mkdtempSync(path.join(os.tmpdir(),"numen-build-"));
 try{
  const result=build(root,temp);
  const source=readExports(path.join(root,"data","characters"));
  assert.equal(result.characters.length,source.length);
  assert.equal(fs.existsSync(path.join(temp,"downloads","ForeverEnchantExport.zip")),false);
  const data=JSON.parse(fs.readFileSync(path.join(temp,"data","catalog.json"),"utf8"));
  assert.equal(data.characters.length,source.length);
  assert.deepEqual(data.characters.map(c=>c.character).sort(),source.map(c=>c.character).sort());
  assert.equal(data.characters.reduce((sum,c)=>sum+c.recipes.length,0),source.reduce((sum,c)=>sum+c.recipes.length,0));
  assert.equal(fs.existsSync(path.join(temp,"data","characters")),false);
 }finally{fs.rmSync(temp,{recursive:true,force:true});}
});
test("invalid exports fail with a filename before publication",()=>{
 const temp=fs.mkdtempSync(path.join(os.tmpdir(),"numen-invalid-"));
 try{fs.writeFileSync(path.join(temp,"broken.json"),"{");assert.throws(()=>readExports(temp),/broken\.json:/);}
 finally{fs.rmSync(temp,{recursive:true,force:true});}
});
test("API candidate build publishes validated API characters, not manual snapshots or raw fields",()=>{
 const temp=fs.mkdtempSync(path.join(os.tmpdir(),"numen-api-"));
 try{
  const c=readExports(path.join(root,"data","characters")).find(c=>c.character==="Pepper Fran");
  const candidate={schema:1,guild:"Team nuMen",characters:[{...c,source:"Blizzard API",rawAccount:"private"}],sync:{syncedAt:c.exportedAt,unavailableProfiles:2,incompleteProfiles:0,unmappedRecipeIds:0,unknownMaterialLists:0,rosterMembers:123}};
  const file=path.join(temp,"candidate.json");
  fs.writeFileSync(file,JSON.stringify(candidate));build(root,path.join(temp,"dist"),file);
  const output=JSON.parse(fs.readFileSync(path.join(temp,"dist","data","catalog.json"),"utf8"));
  assert.deepEqual(output.characters.map(c=>c.character),["Pepper Fran"]);
  assert.equal(output.characters[0].source,"Blizzard API");
  assert.equal(output.characters[0].rawAccount,undefined);
  assert.equal(output.sync.rosterMembers,undefined);
  assert.equal(output.sync.unavailableProfiles,2);
  candidate.characters[0].source="WoW Forever addon";
  fs.writeFileSync(file,JSON.stringify(candidate));
  assert.throws(()=>build(root,path.join(temp,"dist"),file),/Invalid API candidate/);
 }finally{fs.rmSync(temp,{recursive:true,force:true});}
});
test("multi-profession build limits output to validated and separate public records",()=>{
 const temp=fs.mkdtempSync(path.join(os.tmpdir(),"numen-multi-"));
 try{
  const c=readExports(path.join(root,"data","characters")).find(c=>c.character==="Pepper Fran");
  const sync={syncedAt:c.exportedAt,unavailableProfiles:2,incompleteProfiles:0,unmappedRecipeIds:0,unknownMaterialLists:0,rawRoster:"private"};
  const candidate={schema:2,guild:"Team nuMen",professions:[
   {profession:"Enchanting",characters:[{...c,source:"Blizzard API"}],sync},
   {profession:"Engineering",characters:[{...c,profession:"Engineering",source:"Blizzard API",rawAccount:"private",recipes:[{id:19788,name:"Dense Blasting Powder",category:"Components",reagents:[]}]}],sync},
   ...["Alchemy","Blacksmithing","Leatherworking","Tailoring","Cooking"].map(profession=>({profession,characters:[],sync}))
  ]};
  for(const entry of candidate.professions){
   entry.missingRecipes=entry.profession==="Engineering"?[{id:123456,name:"Missing gadget",category:"Other",reagents:[],privateExtra:"not public"}]:[];
   entry.sync={...sync,staticRecipes:1000,staticKnownOverlap:0,missingRecipes:entry.missingRecipes.length,missingUnmappedRecipeIds:0,missingExcludedRecipeIds:0,missingUnknownMaterialLists:0};
  }
  const file=path.join(temp,"candidate.json");
  // Every production-shaped fixture starts with an empty manual list, so
  // legitimate changes to the real list cannot alter the test results.
  const fixtureRoot=path.join(temp,"fixture"),fixtureOut=path.join(temp,"manual-dist");
  fs.mkdirSync(path.join(fixtureRoot,"data"),{recursive:true});
  for(const name of ["index.html","style.css","voting.js","app.js"])fs.copyFileSync(path.join(root,name),path.join(fixtureRoot,name));
  const exclusions=path.join(fixtureRoot,"data","recipe-exclusions.json");
  fs.writeFileSync(exclusions,"{}\n");
  fs.writeFileSync(file,JSON.stringify(candidate));build(fixtureRoot,path.join(temp,"dist"),file);
  const output=JSON.parse(fs.readFileSync(path.join(temp,"dist","data","catalog.json"),"utf8"));
  assert.equal(output.schema,2);
  assert.equal(output.professions[1].missingRecipes[0].name,"Missing gadget");
  assert.equal(output.professions[1].missingRecipes[0].providers,undefined);
  assert.equal(output.professions[1].missingRecipes[0].privateExtra,undefined);
  const allowlist=JSON.parse(fs.readFileSync(path.join(temp,"dist","data","missing-vote-ids.json"),"utf8"));
  assert.deepEqual(allowlist.professions.Engineering,["123456"]);
  assert.deepEqual(allowlist.professions.Enchanting,[]);
  assert.equal(Object.keys(allowlist.professions).length,7);
  assert.equal(fs.existsSync(path.join(temp,"dist","voting.js")),true);
  const hidden=candidate.professions[1].missingRecipes[0];
  // Same ID in another profession and an identically named different recipe
  // remain untouched. Exclusions do not override a learned recipe.
  candidate.professions[2].missingRecipes=[{...hidden}];
  candidate.professions[2].sync.missingRecipes=1;
  hidden.reagents=null;
  candidate.professions[1].missingRecipes.push({...hidden,id:123457,reagents:[]});
  candidate.professions[1].sync.missingRecipes=2;
  candidate.professions[1].sync.missingUnknownMaterialLists=1;
  fs.writeFileSync(file,JSON.stringify(candidate));
  fs.writeFileSync(exclusions,JSON.stringify({Engineering:{123456:"Not available",19788:"Already learned",987654:"Not currently listed"}}));
  const reconciled=path.join(temp,"reconciled.json");
  build(fixtureRoot,fixtureOut,file,reconciled);
  const publicFile=path.join(fixtureOut,"data","catalog.json");
  const indexFile=path.join(fixtureOut,"data","missing-vote-ids.json");
  const filtered=JSON.parse(fs.readFileSync(publicFile,"utf8"));
  const models=normalizeCatalog(filtered);
  assert.deepEqual(models.Engineering.missingRecipes.map(r=>r.id),["123457"]);
  assert.deepEqual(models.Alchemy.missingRecipes.map(r=>r.id),["123456"]);
  assert.deepEqual(models.Engineering.characters[0].recipes.map(r=>r.id),["19788"]);
  assert.equal(models.Engineering.sync.missingRecipes,1);
  assert.equal(models.Engineering.sync.missingUnknownMaterialLists,0);
  assert.deepEqual(JSON.parse(fs.readFileSync(indexFile,"utf8")).professions.Engineering,["123457"]);
  assert.equal(fs.existsSync(path.join(fixtureOut,"data","recipe-exclusions.json")),false);
  assert.equal(fs.readFileSync(publicFile,"utf8").includes("Not available"),false);
  // A positive exact-ID match retires only that entry. Retained exclusions
  // survive missing profiles and static IDs not present in the scan.
  assert.deepEqual(JSON.parse(fs.readFileSync(reconciled,"utf8")),{Engineering:{123456:"Not available",987654:"Not currently listed"}});
  assert.equal(persistExclusions(exclusions,reconciled),1);
  // A later scan after the last provider unlearns it must show it as missing,
  // and it must be votable again without any manual intervention.
  const learned=candidate.professions[1].characters[0].recipes.pop();
  candidate.professions[1].missingRecipes.push(learned);
  candidate.professions[1].sync.missingRecipes++;
  fs.writeFileSync(file,JSON.stringify(candidate));
  const next=path.join(temp,"next-reconciled.json");
  build(fixtureRoot,fixtureOut,file,next);
  assert.deepEqual(JSON.parse(fs.readFileSync(indexFile,"utf8")).professions.Engineering.sort(),["123457","19788"]);
  assert.equal(fs.existsSync(next),false);
  candidate.professions[1].missingRecipes.pop();
  candidate.professions[1].characters[0].recipes.push(learned);
  candidate.professions[1].sync.missingRecipes--;
  fs.writeFileSync(file,JSON.stringify(candidate));
  build(fixtureRoot,fixtureOut,file);
  const published=fs.readFileSync(publicFile,"utf8");
  fs.writeFileSync(exclusions,JSON.stringify({Engineering:{"123456":true}}));
  assert.throws(()=>build(fixtureRoot,fixtureOut,file),/recipe-exclusions\.json: Invalid exclusion note/);
  assert.equal(fs.readFileSync(publicFile,"utf8"),published);
  fs.writeFileSync(exclusions,"{}\n");
  build(fixtureRoot,fixtureOut,file);
  assert.deepEqual(normalizeCatalog(JSON.parse(fs.readFileSync(publicFile,"utf8"))).Engineering.missingRecipes.map(r=>r.id).sort(),["123456","123457"]);
  assert.deepEqual(JSON.parse(fs.readFileSync(indexFile,"utf8")).professions.Engineering.sort(),["123456","123457"]);
  // Restore fixture for the pre-existing invalid catalogue tests.
  candidate.professions[1].missingRecipes=[{...hidden,reagents:[]}];
  candidate.professions[1].sync={...candidate.professions[1].sync,missingRecipes:1,missingUnknownMaterialLists:0};
  candidate.professions[2].missingRecipes=[];
  candidate.professions[2].sync.missingRecipes=0;
  delete candidate.professions[0].missingRecipes;
  fs.writeFileSync(file,JSON.stringify(candidate));
  assert.throws(()=>build(root,path.join(temp,"dist"),file),/missing static recipe catalogues/);
  candidate.professions[0].missingRecipes=[];
  assert.deepEqual(output.professions.map(p=>p.profession),["Enchanting","Engineering","Alchemy","Blacksmithing","Leatherworking","Tailoring","Cooking"]);
  assert.equal(output.professions[1].characters[0].rawAccount,undefined);
  assert.equal(output.professions[1].sync.rawRoster,undefined);
  candidate.professions[1].sync={...candidate.professions[1].sync,syncedAt:"2026-01-01T00:00:00Z"};
  fs.writeFileSync(file,JSON.stringify(candidate));
  assert.throws(()=>build(root,path.join(temp,"dist"),file),/Inconsistent API candidate timestamps/);
 }finally{fs.rmSync(temp,{recursive:true,force:true});}
});
test("manual exclusions accept only configured professions and canonical Spell IDs",()=>{
 const temp=fs.mkdtempSync(path.join(os.tmpdir(),"numen-exclusions-"));
 try{
  const file=path.join(temp,"recipe-exclusions.json");
  fs.writeFileSync(file,JSON.stringify({Enchanting:{"12345":"Recipe name / reason"},Cooking:{"54321":""}}));
  const rows=readExclusions(file);
  assert.equal(rows.get("Enchanting").get("12345"),"Recipe name / reason");
  assert.equal(rows.get("Cooking").get("54321"),"");
  for(const invalid of [{enchanting:{}},{Mining:{}},{Enchanting:[]},{Enchanting:{"0123":""}},{Enchanting:{"-123":""}},{Enchanting:{"9007199254740992":""}},{Enchanting:{"123":"line\nbreak"}},{Enchanting:{"123":"a".repeat(301)}},null]){
   fs.writeFileSync(file,JSON.stringify(invalid));assert.throws(()=>readExclusions(file),/recipe-exclusions\.json:/);
  }
  fs.writeFileSync(file,"{");assert.throws(()=>readExclusions(file),/recipe-exclusions\.json:/);
 }finally{fs.rmSync(temp,{recursive:true,force:true});}
});

test("reconciliation requires a learned Blizzard ID in the same profession",()=>{
 const exclusions=new Map([["Enchanting",new Map([["42","same name"],["43","old export"],["44","known"],["45","unknown"]])],["Cooking",new Map([["44","same ID different profession"]])]]);
 const model={professions:{
  Enchanting:{characters:[{source:"Blizzard API",recipes:[{id:"44",name:"Enchant"}]},{source:"WoW Forever addon",recipes:[{id:"43"}]}],missingRecipes:[{id:"42",name:"Enchant"}]},
  Cooking:{characters:[],missingRecipes:[]}
 }};
 assert.equal(reconcileExclusions(model,exclusions,()=>{}),1);
 assert.deepEqual([...exclusions.get("Enchanting").keys()],["42","43","45"]);
 assert.equal(exclusions.get("Cooking").has("44"),true);
 assert.equal(reconcileExclusions(model,exclusions,()=>{}),0);
});
test("persistence rejects artifacts that add, change, or replace entries",()=>{
 const temp=fs.mkdtempSync(path.join(os.tmpdir(),"numen-reconcile-"));
 try{
  const file=path.join(temp,"exclusions.json"),artifact=path.join(temp,"artifact.json");
  const original=JSON.stringify({Enchanting:{"12":"A","13":"B"},Cooking:{"12":"C"}});
  fs.writeFileSync(file,original);
  for(const payload of [{Enchanting:{"13":"B","14":"D"},Cooking:{"12":"C"}},{Enchanting:{"13":"changed"},Cooking:{"12":"C"}},{Enchanting:{"13":"B"}},{Enchanting:{"13":"B"},Alchemy:{"12":"C"}},JSON.parse(original)]){
   fs.writeFileSync(artifact,JSON.stringify(payload));
   assert.throws(()=>persistExclusions(file,artifact),/Reconciliation/);
   assert.equal(fs.readFileSync(file,"utf8"),original);
  }
  fs.writeFileSync(artifact,JSON.stringify({Enchanting:{"13":"B"},Cooking:{"12":"C"}}));
  assert.equal(persistExclusions(file,artifact),1);
  assert.deepEqual(JSON.parse(fs.readFileSync(file,"utf8")),{Enchanting:{"13":"B"},Cooking:{"12":"C"}});
 }finally{fs.rmSync(temp,{recursive:true,force:true});}
});
