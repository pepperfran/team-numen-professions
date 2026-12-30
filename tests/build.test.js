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
