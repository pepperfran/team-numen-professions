"use strict";
const fs=require("node:fs");
const path=require("node:path");
const {execFileSync}=require("node:child_process");
const {validateSnapshot,normalizeGuild,mergeRecipes}=require("../app.js");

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
 if(input.guild!=="Team nuMen"||!input.sync||!Array.isArray(input.characters)||!input.characters.length||
  !input.characters.every(c=>c.source==="Blizzard API")||
  !input.characters.some(c=>c.character.toLowerCase()==="pepper fran"))throw Error("Invalid API candidate or missing anchor.");
 const model=normalizeGuild(input);
 if(!model.sync||!model.characters.every(c=>c.exportedAt===model.sync.syncedAt))throw Error("Inconsistent API candidate timestamps.");
 return model;
}
function build(root=path.resolve(__dirname,".."),out=path.join(root,"dist"),candidate=null){
 const model=candidate?readCandidate(candidate):normalizeGuild({schema:1,characters:readExports(path.join(root,"data","characters"))});
 // Validate every export and duplicate before changing the output.
 fs.mkdirSync(path.join(out,"data"),{recursive:true});
 fs.mkdirSync(path.join(out,"downloads"),{recursive:true});
 for(const name of ["index.html","style.css","app.js"])fs.copyFileSync(path.join(root,name),path.join(out,name));
 fs.writeFileSync(path.join(out,".nojekyll"),"");
 fs.writeFileSync(path.join(out,"data","catalog.json"),JSON.stringify({schema:1,guild:"Team nuMen",characters:model.characters.map(({key,...c})=>c),...(model.sync?{sync:model.sync}:{})},null,2)+"\n");
 const archive=path.join(out,"downloads","ForeverEnchantExport.zip");
 if(fs.existsSync(archive))fs.unlinkSync(archive);
 execFileSync("python3",["-m","zipfile","-c",archive,"ForeverEnchantExport"],{cwd:path.join(root,"addon")});
 console.log("Built "+model.characters.length+" enchanter(s), "+mergeRecipes(model.characters).length+" distinct recipes.");
 return model;
}
if(require.main===module){
 try{const args=process.argv.slice(2);if(args.length&&!(args.length===2&&args[0]==="--sync"))throw Error("Usage: node scripts/build.js [--sync candidate.json]");build(undefined,undefined,args[1]||null);}catch(e){console.error("Build failed: "+e.message);process.exitCode=1;}
}
module.exports={readExports,readCandidate,build};
