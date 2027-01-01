"use strict";
const fs=require("node:fs");
const path=require("node:path");
const {validateSnapshot,normalizeGuild,normalizeCatalog,mergeRecipes,professions}=require("../app.js");

function readExports(dir){
 const files=fs.readdirSync(dir,{withFileTypes:true}).filter(e=>e.isFile()&&e.name.toLowerCase().endsWith(".json")).map(e=>e.name).sort();
 if(files.length>200)throw Error("Too many character exports (maximum 200).");
 return files.map(name=>{
  const file=path.join(dir,name);
  try{
   if(fs.statSync(file).size>2*1024*1024)throw Error("File exceeds 2 MiB.");
   // Only the fields required by the read-only catalogue are published by the build.
   return validateSnapshot(JSON.parse(fs.readFileSync(file,"utf8").replace(/^\uFEFF/,"")));
  }catch(err){throw Error(name+": "+err.message);}
 });
}
function readCandidate(file){
 if(fs.statSync(file).size>30*1024*1024)throw Error("API candidate exceeds 30 MiB.");
 const input=JSON.parse(fs.readFileSync(file,"utf8"));
 if(input.guild!=="Team nuMen")throw Error("Invalid API candidate guild.");
 const entries=input.schema===2?input.professions:[{profession:"Enchanting",characters:input.characters,sync:input.sync}];
 if(!Array.isArray(entries)||!entries.every(entry=>entry&&entry.sync&&Array.isArray(entry.characters)&&entry.characters.every(c=>c&&c.source==="Blizzard API")))throw Error("Invalid API candidate.");
 const models=normalizeCatalog(input);
 if(input.schema===2&&Object.keys(models).length!==Object.keys(professions).length)throw Error("Production candidate is missing configured professions.");
 if(input.schema===2&&Object.values(models).some(m=>m.missingRecipes===null))throw Error("Production candidate is missing static recipe catalogues.");
 const reference=models.Enchanting.sync?.syncedAt;
 if(!reference||!Object.values(models).every(m=>m.sync?.syncedAt===reference&&m.characters.every(c=>c.exportedAt===reference)))throw Error("Inconsistent API candidate timestamps.");
 return input.schema===2?{professions:models}:models.Enchanting;
}
function serialize(model){
 const entry=m=>({characters:m.characters.map(({key,...c})=>c),...(m.sync?{sync:m.sync}:{}),...(m.missingRecipes!==null?{missingRecipes:m.missingRecipes.map(({missing,providers,materialConflict,...r})=>r)}:{})});
 if(model.professions)return {schema:2,guild:"Team nuMen",professions:Object.entries(model.professions).map(([profession,m])=>({profession,...entry(m)}))};
 return {schema:1,guild:"Team nuMen",...entry(model)};
}
// Repository-owned, exact Spell IDs only. An exclusion is never interpreted as
// evidence that an unlisted recipe should also be hidden.
function readExclusions(file){
 try{
  if(fs.statSync(file).size>1024*1024)throw Error("File exceeds 1 MiB.");
  const raw=JSON.parse(fs.readFileSync(file,"utf8"));
  const isObject=v=>v!==null&&typeof v==="object"&&!Array.isArray(v);
  if(!isObject(raw)||Object.keys(raw).some(p=>!Object.hasOwn(professions,p)))throw Error("Expected an object with supported profession names.");
  const result=new Map();
  for(const [profession,rows] of Object.entries(raw)){
   if(!isObject(rows)||Object.keys(rows).length>5000)throw Error("Invalid exclusion list for "+profession+".");
   const ids=new Map();
   for(const [id,note] of Object.entries(rows)){
    if(!/^[1-9]\d*$/.test(id)||!Number.isSafeInteger(Number(id)))throw Error("Invalid Spell ID in "+profession+": "+JSON.stringify(id));
    if(typeof note!=="string"||note.length>300||/[\u0000-\u001f\u007f]/.test(note))throw Error("Invalid exclusion note for "+profession+" / "+id+".");
    ids.set(id,note);
   }
   result.set(profession,ids);
  }
  return result;
 }catch(err){throw Error("recipe-exclusions.json: "+err.message);}
}
// Only the freshly validated Blizzard character profiles can retire a manual
// exclusion. A static recipe listing, missing profile, same-name recipe or
// historic addon export alone is not evidence that the recipe is obtainable.
function reconcileExclusions(model,exclusions,log=console.log){
 let removed=0;
 for(const [profession,m] of Object.entries(model.professions||{Enchanting:model})){
  const ids=exclusions.get(profession);
  if(!ids?.size)continue;
  const learned=new Set(m.characters.filter(c=>c.source==="Blizzard API").flatMap(c=>c.recipes.map(r=>r.id)));
  for(const [id,note] of ids){
   if(!learned.has(id))continue;
   ids.delete(id);
   removed++;
   log("Manual exclusion retired (learned in Blizzard profile): "+JSON.stringify({profession,spellId:id,note}));
  }
 }
 return removed;
}
function applyExclusions(model,exclusions,log=console.log){
 for(const [profession,m] of Object.entries(model.professions||{Enchanting:model})){
  const ids=exclusions.get(profession);
  if(!ids?.size||m.missingRecipes===null)continue;
  const applied=new Set();
  const remaining=m.missingRecipes.filter(r=>{
   if(!ids.has(r.id))return true;
   applied.add(r.id);
   log("Manual exclusion: "+JSON.stringify({profession,spellId:r.id,name:r.name,note:ids.get(r.id)}));
   return false;
  });
  m.missingRecipes=remaining;
  m.sync={...m.sync,missingRecipes:remaining.length,missingUnknownMaterialLists:remaining.filter(r=>r.reagents===null).length};
  log("Manual exclusions for "+profession+": "+applied.size+" applied; "+(ids.size-applied.size)+" not currently missing (retained for future syncs).");
 }
 return model;
}
function build(root=path.resolve(__dirname,".."),out=path.join(root,"dist"),candidate=null,reconciledFile=null){
 const model=candidate?readCandidate(candidate):normalizeGuild({schema:1,characters:readExports(path.join(root,"data","characters"))});
 // Validate all inputs and apply exclusions before changing the output. Known
 // recipes are never filtered; the voting allowlist uses the same missing list.
 const exclusions=readExclusions(path.join(root,"data","recipe-exclusions.json"));
 const retired=candidate?reconcileExclusions(model,exclusions):0;
 applyExclusions(model,exclusions);
 fs.mkdirSync(path.join(out,"data"),{recursive:true});
 for(const name of ["index.html","style.css","voting.js","app.js"])fs.copyFileSync(path.join(root,name),path.join(out,name));
 fs.writeFileSync(path.join(out,".nojekyll"),"");
 fs.writeFileSync(path.join(out,"data","catalog.json"),JSON.stringify(serialize(model),null,2)+"\n");
 // Vote API uses a compact, allowlisted index, not user-supplied recipe IDs.
 if(model.professions)fs.writeFileSync(path.join(out,"data","missing-vote-ids.json"),JSON.stringify({schema:1,professions:Object.fromEntries(Object.entries(model.professions).map(([p,m])=>[p,(m.missingRecipes||[]).map(r=>r.id)]))})+"\n");
 else fs.rmSync(path.join(out,"data","missing-vote-ids.json"),{force:true});
 // Remove the retired addon from an existing local build; fresh CI has no downloads.
 const archive=path.join(out,"downloads","ForeverEnchantExport.zip");
 if(fs.existsSync(archive))fs.unlinkSync(archive);
 if(fs.existsSync(path.join(out,"downloads"))&&!fs.readdirSync(path.join(out,"downloads")).length)fs.rmdirSync(path.join(out,"downloads"));
 for(const [profession,m] of Object.entries(model.professions||{Enchanting:model}))console.log("Built "+profession+": "+m.characters.length+" crafter(s), "+mergeRecipes(m.characters).length+" distinct recipes"+(m.missingRecipes===null?".":", "+m.missingRecipes.length+" missing recipes."));
 // The read-only build emits a separate file for the narrowly scoped
 // persistence job only when a validated live scan actually retires entries.
 if(retired&&reconciledFile){
  const remaining=Object.fromEntries([...exclusions].map(([p,ids])=>[p,Object.fromEntries(ids)]));
  fs.writeFileSync(reconciledFile,JSON.stringify(remaining,null,2)+"\n",{flag:"wx"});
 }
 return model;
}
if(require.main===module){
 try{const args=process.argv.slice(2);if(args.length&&!(args.length===2&&args[0]==="--sync"))throw Error("Usage: node scripts/build.js [--sync candidate.json]");build(undefined,undefined,args[1]||null,process.env.RECONCILED_EXCLUSIONS_FILE||null);}catch(e){console.error("Build failed: "+e.message);process.exitCode=1;}
}
module.exports={readExports,readCandidate,readExclusions,applyExclusions,reconcileExclusions,build};
