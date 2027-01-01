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
function build(root=path.resolve(__dirname,".."),out=path.join(root,"dist"),candidate=null){
 const model=candidate?readCandidate(candidate):normalizeGuild({schema:1,characters:readExports(path.join(root,"data","characters"))});
 // Validate every export and duplicate before changing the output.
 fs.mkdirSync(path.join(out,"data"),{recursive:true});
 for(const name of ["index.html","style.css","voting.js","app.js"])fs.copyFileSync(path.join(root,name),path.join(out,name));
 fs.writeFileSync(path.join(out,".nojekyll"),"");
 fs.writeFileSync(path.join(out,"data","catalog.json"),JSON.stringify(serialize(model),null,2)+"\n");
 // Vote API uses a compact, allowlisted index, not user-supplied recipe IDs.
 if(model.professions)fs.writeFileSync(path.join(out,"data","missing-vote-ids.json"),JSON.stringify({schema:1,professions:Object.fromEntries(Object.entries(model.professions).map(([p,m])=>[p,(m.missingRecipes||[]).filter(r=>r.availability!=="hidden").map(r=>r.id)]))})+"\n");
 else fs.rmSync(path.join(out,"data","missing-vote-ids.json"),{force:true});
 // Remove the retired addon from an existing local build; fresh CI has no downloads.
 const archive=path.join(out,"downloads","ForeverEnchantExport.zip");
 if(fs.existsSync(archive))fs.unlinkSync(archive);
 if(fs.existsSync(path.join(out,"downloads"))&&!fs.readdirSync(path.join(out,"downloads")).length)fs.rmdirSync(path.join(out,"downloads"));
 for(const [profession,m] of Object.entries(model.professions||{Enchanting:model}))console.log("Built "+profession+": "+m.characters.length+" crafter(s), "+mergeRecipes(m.characters).length+" distinct recipes"+(m.missingRecipes===null?".":", "+m.missingRecipes.length+" missing recipes."));
 return model;
}
if(require.main===module){
 try{const args=process.argv.slice(2);if(args.length&&!(args.length===2&&args[0]==="--sync"))throw Error("Usage: node scripts/build.js [--sync candidate.json]");build(undefined,undefined,args[1]||null);}catch(e){console.error("Build failed: "+e.message);process.exitCode=1;}
}
module.exports={readExports,readCandidate,build};
