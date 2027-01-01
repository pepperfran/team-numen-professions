"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const os=require("node:os");
const {readExports,build}=require("../scripts/build");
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
   entry.missingRecipes=entry.profession==="Engineering"?[{id:123456,name:"Missing gadget",category:"Other",reagents:[],privateExtra:"not public"},{id:123457,name:"Excluded gadget",category:"Other",reagents:[],availability:"hidden"}]:[];
   entry.sync={...sync,staticRecipes:1000,staticKnownOverlap:0,missingRecipes:entry.missingRecipes.length,missingUnmappedRecipeIds:0,missingExcludedRecipeIds:0,missingUnknownMaterialLists:0};
  }
  const file=path.join(temp,"candidate.json");
  fs.writeFileSync(file,JSON.stringify(candidate));build(root,path.join(temp,"dist"),file);
  const output=JSON.parse(fs.readFileSync(path.join(temp,"dist","data","catalog.json"),"utf8"));
  assert.equal(output.schema,2);
  assert.ok(output.professions[1].missingRecipes.some(r=>r.name==="Missing gadget"));
  assert.equal(output.professions[1].missingRecipes.find(r=>r.id==="123457").availability,"hidden");
  assert.equal(output.professions[1].missingRecipes[0].providers,undefined);
  assert.equal(output.professions[1].missingRecipes[0].privateExtra,undefined);
  const allowlist=JSON.parse(fs.readFileSync(path.join(temp,"dist","data","missing-vote-ids.json"),"utf8"));
  assert.deepEqual(allowlist.professions.Engineering,["123456"]);
  assert.deepEqual(allowlist.professions.Enchanting,[]);
  assert.equal(Object.keys(allowlist.professions).length,7);
  assert.equal(fs.existsSync(path.join(temp,"dist","voting.js")),true);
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
