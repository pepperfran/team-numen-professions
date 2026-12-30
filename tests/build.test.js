"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const os=require("node:os");
const {readExports,build}=require("../scripts/build");
const root=path.join(__dirname,"..");
test("production build outputs only approved static files and the existing addon",()=>{
 const temp=fs.mkdtempSync(path.join(os.tmpdir(),"numen-build-"));
 try{
  const result=build(root,temp);
  const source=readExports(path.join(root,"data","characters"));
  assert.equal(result.characters.length,source.length);
  assert.ok(fs.existsSync(path.join(temp,"downloads","ForeverEnchantExport.zip")));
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
   {profession:"Engineering",characters:[{...c,profession:"Engineering",source:"Blizzard API",rawAccount:"private",recipes:[{id:19788,name:"Dense Blasting Powder",category:"Components",reagents:[]}]}],sync}
  ]};
  const file=path.join(temp,"candidate.json");
  fs.writeFileSync(file,JSON.stringify(candidate));build(root,path.join(temp,"dist"),file);
  const output=JSON.parse(fs.readFileSync(path.join(temp,"dist","data","catalog.json"),"utf8"));
  assert.equal(output.schema,2);
  assert.deepEqual(output.professions.map(p=>p.profession),["Enchanting","Engineering"]);
  assert.equal(output.professions[1].characters[0].rawAccount,undefined);
  assert.equal(output.professions[1].sync.rawRoster,undefined);
  candidate.professions[1].sync={...sync,syncedAt:"2026-01-01T00:00:00Z"};
  fs.writeFileSync(file,JSON.stringify(candidate));
  assert.throws(()=>build(root,path.join(temp,"dist"),file),/Inconsistent API candidate timestamps/);
 }finally{fs.rmSync(temp,{recursive:true,force:true});}
});
test("guild recommendations are validated owner configuration, not API or addon-supplied flags",()=>{
 const temp=fs.mkdtempSync(path.join(os.tmpdir(),"numen-recommendation-"));
 try{
  build(root,temp);
  const output=JSON.parse(fs.readFileSync(path.join(temp,"data","catalog.json"),"utf8"));
  const {readRecommendations}=require("../scripts/build");
  const owner=readRecommendations(root);
  assert.deepEqual(output.recommendations,owner);
  assert.ok(owner.professions.Enchanting.length>0&&owner.professions.Engineering.length>0);
  assert.ok(output.characters.every(c=>c.recipes.every(r=>!Object.hasOwn(r,"recommended"))));
  const syntheticRoot=path.join(temp,"synthetic");
  fs.mkdirSync(path.join(syntheticRoot,"data"),{recursive:true});
  const file=path.join(syntheticRoot,"data","guild-recommendations.json");
  fs.writeFileSync(file,JSON.stringify({schema:1,professions:{Enchanting:[{id:7421,name:"Runed Copper Rod",secret:"not published"}]}}));
  assert.deepEqual(readRecommendations(syntheticRoot).professions.Enchanting,[{id:7421,name:"Runed Copper Rod"}]);
  fs.writeFileSync(file,JSON.stringify({schema:1,professions:{Enchanting:[{id:7421,name:"Runed Copper Rod"},{id:7421,name:"Duplicate"}]}}));
  assert.throws(()=>readRecommendations(syntheticRoot),/duplicate guild recommendation/);
 }finally{fs.rmSync(temp,{recursive:true,force:true});}
});
