"use strict";
const fs=require("node:fs");
const path=require("node:path");
const {readExclusions}=require("./build");

// Recheck that the artifact can only remove existing exclusions in the exact
// checked-out revision. The write-enabled job never accesses Blizzard secrets.
function persistExclusions(file,artifact){
 const before=readExclusions(file),after=readExclusions(artifact);
 if(before.size!==after.size)throw Error("Reconciliation altered profession keys.");
 let removed=0;
 for(const [profession,ids] of before){
  const retained=after.get(profession);
  if(!retained)throw Error("Reconciliation removed a profession key.");
  for(const [id,note] of retained){
   if(!ids.has(id)||ids.get(id)!==note)throw Error("Reconciliation added or edited an exclusion.");
  }
  removed+=ids.size-retained.size;
 }
 if(!removed)throw Error("Reconciliation contains no removed exclusions.");
 const raw=Object.fromEntries([...after].map(([p,ids])=>[p,Object.fromEntries(ids)]));
 fs.writeFileSync(file,JSON.stringify(raw,null,2)+"\n");
 console.log("Persisting "+removed+" confirmed recipe exclusion removal(s).");
 return removed;
}
if(require.main===module){
 try{
  if(process.argv.length!==3)throw Error("Usage: node scripts/persist-exclusions.js reconciled.json");
  persistExclusions(path.resolve(__dirname,"../data/recipe-exclusions.json"),process.argv[2]);
 }catch(e){console.error(e.message);process.exitCode=1;}
}
module.exports={persistExclusions};
