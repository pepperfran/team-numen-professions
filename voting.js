"use strict";
(function(root){
 const storageKey="team-numen-voter-v1";
 const voterPattern=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
 const key=(profession,id)=>profession+":"+id;
 function readVoter(storage){try{const id=storage.getItem(storageKey);return voterPattern.test(id||"")?id:null;}catch{return null;}}
 function voterForWrite(storage,crypto){
  const existing=readVoter(storage);if(existing)return existing;
  try{const id=crypto.randomUUID();storage.setItem(storageKey,id);if(readVoter(storage)===id)return id;}catch{}
  throw Error("Enable browser storage to vote.");
 }
 function parseVote(v){
  if(!v||!Number.isSafeInteger(v.count)||v.count<0||typeof v.voted!=="boolean"||(v.voted&&v.count===0))throw Error("Invalid voting response.");
  return {count:v.count,voted:v.voted};
 }
 function rankWanted(recipes,counts){
  return recipes.filter(r=>(counts[key(r.profession,r.id)]?.count||0)>0).sort((a,b)=>counts[key(b.profession,b.id)].count-counts[key(a.profession,a.id)].count||a.name.localeCompare(b.name,"en"));
 }
 function client(url,{storage,crypto,fetcher=root.fetch}={}){
  const base=new URL(url);
  if(base.protocol!=="https:"||base.username||base.password||base.pathname!=="/"||base.search||base.hash)throw Error("Invalid voting URL.");
  const call=async(path,options)=>{
   let r;
   try{r=await fetcher(base.origin+path,{credentials:"omit",cache:"no-store",redirect:"error",...options});}catch{throw Error("Voting temporarily unavailable. Please try again.");}
   if(!r.ok){const j=await r.json().catch(()=>null);throw Error(typeof j?.error==="string"?j.error:"Voting temporarily unavailable.");}
   return r.json();
  };
  return {
   async read(){
    const id=readVoter(storage),j=await call("/votes",{headers:id?{"X-Voter-ID":id}:{}});
    if(!j?.votes||typeof j.votes!=="object"||Array.isArray(j.votes))throw Error("Invalid voting response.");
    const votes=Object.create(null);
    for(const [k,v] of Object.entries(j.votes))votes[k]=parseVote(v);
    return votes;
   },
   async set(profession,id,voted){
    const voter=voterForWrite(storage,crypto);
    const j=await call("/vote",{method:"PUT",headers:{"Content-Type":"application/json","X-Voter-ID":voter},body:JSON.stringify({profession,id,voted})});
    if(j.key!==key(profession,id))throw Error("Invalid voting response.");
    return parseVote(j);
   }
  };
 }
 const api={key,client,rankWanted,readVoter,voterForWrite};
 if(typeof module!=="undefined")module.exports=api;
 else root.NumenVoting=api;
})(typeof globalThis!=="undefined"?globalThis:this);
