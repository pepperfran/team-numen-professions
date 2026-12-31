"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const crypto=require("node:crypto").webcrypto;
const {client,key,rankWanted,readVoter,voterForWrite}=require("../voting");
const origin="https://pepperfran.github.io", api="https://team-numen-votes.nyktiqt.workers.dev";
const a="12345678-1234-4123-8123-123456789abc", b="12345678-1234-4123-8123-123456789abd";
const allow=new Set(["Enchanting:555","Cooking:555","Cooking:666"]);
const schema=fs.readFileSync(path.join(__dirname,"../worker/schema.sql"),"utf8");
const store=()=>{const m=new Map();return {getItem:k=>m.get(k),setItem:(k,v)=>m.set(k,v)}};
const counts=new Map();
function makeLimit(n){const m=new Map();return {limit:async({key})=>{m.set(key,(m.get(key)||0)+1);return {success:m.get(key)<=n}}};}
// D1 adapter uses real SQLite where available; CI also exercises SQL constraints.
function dbAdapter(){
 const {DatabaseSync}=require("node:sqlite");
 const db=new DatabaseSync(":memory:");db.exec(schema);
 function stmt(sql,args=[]){
  return {sql,args,bind:(...args)=>stmt(sql,args),first:async()=>db.prepare(sql).get(...args),all:async()=>({results:db.prepare(sql).all(...args)})};
 }
 return {db,prepare:stmt,batch:async stmts=>{
  db.exec("BEGIN");try{const results=stmts.map(({sql,args})=>sql.startsWith("SELECT")?{results:db.prepare(sql).all(...args)}:db.prepare(sql).run(...args));db.exec("COMMIT");return results;}
  catch(e){db.exec("ROLLBACK");throw e;}
 }};
}
function edgeCache(){
 const entries=new Map();let now=0;
 return {
  entries, advance:ms=>{now+=ms;},
  match:async key=>{const entry=entries.get(key);return entry&&entry.until>now?entry.response.clone():undefined;},
  put:async(key,response)=>{const maxAge=Number(/max-age=(\d+)/.exec(response.headers.get("Cache-Control"))[1]);entries.set(key,{response:response.clone(),until:now+maxAge*1000});},
  delete:async key=>entries.delete(key)
 };
}
async function fixture(browser=20,network=100,read=120){
 const {createHandler}=await import("../worker/index.mjs");
 const DB=dbAdapter();
 const env={DB,BROWSER_LIMIT:makeLimit(browser),NETWORK_LIMIT:makeLimit(network),READ_LIMIT:makeLimit(read)};
 const cache=edgeCache();
 const handle=createHandler({getCatalog:async()=>allow,getCache:()=>cache});
 const call=async(path,{method="GET",id=a,body,ip="192.0.2.1",site=origin,headers={}}={})=>{
  const h=new Headers(headers);if(site!==null)h.set("Origin",site);if(id!==null)h.set("X-Voter-ID",id);if(ip!==null)h.set("CF-Connecting-IP",ip);
  if(body!==undefined&&!h.has("Content-Type"))h.set("Content-Type","application/json");
  return handle(new Request(api+path,{method,headers:h,...(body===undefined?{}:{body:typeof body==="string"?body:JSON.stringify(body)})}),env);
 };
 return {call,DB,env,cache};
}
const vote=(profession="Enchanting",id="555",voted=true)=>({profession,id,voted});
test("browser token is generated only for a write, survives reload and requires storage",()=>{
 const s=store();assert.equal(readVoter(s),null);
 const id=voterForWrite(s,crypto);assert.equal(readVoter(s),id);assert.equal(voterForWrite(s,crypto),id);
 assert.throws(()=>voterForWrite({getItem:()=>null,setItem:()=>{}},crypto),/Enable browser storage/);
});
test("rank shows only positive counts, sorts by total and isolates professions",()=>{
 const recipes=[{profession:"Enchanting",id:"555",name:"Enchant"},{profession:"Cooking",id:"555",name:"Food"},{profession:"Cooking",id:"666",name:"Soup"},{profession:"Cooking",id:"777",name:"None"}];
 const c={[key("Enchanting","555")]:{count:1},[key("Cooking","555")]:{count:4},[key("Cooking","666")]:{count:2}};
 assert.deepEqual(rankWanted(recipes,c).map(r=>r.name),["Food","Soup","Enchant"]);
});
test("duplicate requests are idempotent and two browsers can vote and withdraw independently",async()=>{
 const {call,DB}=await fixture();
 let r=await call("/vote",{method:"PUT",body:vote()});assert.equal(r.status,200);assert.equal((await r.json()).count,1);
 r=await call("/vote",{method:"PUT",body:vote()});assert.equal((await r.json()).count,1);
 r=await call("/vote",{method:"PUT",id:b,body:vote()});assert.equal((await r.json()).count,2);
 r=await call("/votes",{id:null});assert.deepEqual((await r.json()).votes["Enchanting:555"],{count:2,voted:false});
 r=await call("/votes",{id:a});assert.deepEqual((await r.json()).votes["Enchanting:555"],{count:2,voted:true});
 assert.equal(DB.db.prepare("SELECT COUNT(*) AS n FROM votes").get().n,2);
 assert.ok(DB.db.prepare("SELECT voter_hash FROM votes").all().every(x=>x.voter_hash.length===64&&x.voter_hash!==a&&x.voter_hash!==b));
 r=await call("/vote",{method:"PUT",body:vote("Enchanting","555",false)});assert.deepEqual(await r.json(),{key:"Enchanting:555",count:1,voted:false});
 r=await call("/vote",{method:"PUT",body:vote("Enchanting","555",false)});assert.equal((await r.json()).count,1);
});
test("same spell ID in another profession does not share votes",async()=>{
 const {call}=await fixture();
 await call("/vote",{method:"PUT",body:vote()});
 await call("/vote",{method:"PUT",body:vote("Cooking")});
 const j=await (await call("/votes")).json();assert.deepEqual(j.votes,{"Cooking:555":{count:1,voted:true},"Enchanting:555":{count:1,voted:true}});
});
test("learned or arbitrary recipes cannot receive votes; a learned recipe is hidden from totals",async()=>{
 const {call}=await fixture();
 await call("/vote",{method:"PUT",body:vote()});allow.delete("Enchanting:555");
 try{
  assert.equal((await call("/vote",{method:"PUT",body:vote()})).status,409);
  assert.deepEqual((await (await call("/votes")).json()).votes,{});
  assert.equal((await call("/vote",{method:"PUT",body:vote("Cooking","999")})).status,409);
 }finally{allow.add("Enchanting:555");}
});
test("browser rate limit rejects the twenty-first write and network limit rejects excessive changed IDs",async()=>{
 const {call}=await fixture(20,100);
 for(let i=0;i<20;i++)assert.equal((await call("/vote",{method:"PUT",body:vote()})).status,200);
 const blocked=await call("/vote",{method:"PUT",body:vote()});assert.equal(blocked.status,429);assert.equal(blocked.headers.get("Retry-After"),"60");
 assert.equal((await call("/vote",{method:"PUT",id:b,body:vote()})).status,200);
 const n=await fixture(20,100);
 for(let i=0;i<100;i++){const id=crypto.randomUUID();assert.equal((await n.call("/vote",{method:"PUT",id,body:vote()})).status,200);}
 assert.equal((await n.call("/vote",{method:"PUT",id:crypto.randomUUID(),body:vote()})).status,429);
 assert.equal((await n.call("/vote",{method:"PUT",id:crypto.randomUUID(),ip:"192.0.2.2",body:vote()})).status,200);
 assert.equal((await n.call("/votes")).status,200);
});
test("invalid inputs, foreign origins, content and methods are rejected",async()=>{
 const {call,DB}=await fixture();
 for(const opts of [{id:"invalid"},{id:null},{site:"https://example.test"},{site:null},{ip:null},{body:vote("Mining")},{body:vote("Cooking","javascript:alert(1)")},{body:{profession:"Cooking",id:"666",voted:"true"}},{body:"x".repeat(2000)},{headers:{"Content-Type":"text/plain"}}]){
  const r=await call("/vote",{method:"PUT",body:vote(),...opts});assert.ok([400,403].includes(r.status),String(r.status));
 }
 assert.equal((await call("/vote",{method:"POST",body:vote()})).status,405);
 assert.equal((await call("/vote?query=x",{method:"PUT",body:vote()})).status,400);
 assert.equal((await call("/unknown")).status,404);
 assert.equal(DB.db.prepare("SELECT COUNT(*) AS n FROM votes").get().n,0);
 const pre=await call("/vote",{method:"OPTIONS",id:null});assert.equal(pre.status,204);assert.equal(pre.headers.get("Access-Control-Allow-Origin"),origin);
});
test("client uses server response and persists votes across a simulated reload",async()=>{
 const {call}=await fixture(),s=store();
 const fetcher=(url,options)=>call(new URL(url).pathname,{method:options.method||"GET",id:options.headers["X-Voter-ID"]||null,body:options.body});
 const c=client(api,{storage:s,crypto,fetcher});assert.equal(Object.keys(await c.read()).length,0);assert.equal(readVoter(s),null);
 assert.deepEqual(await c.set("Enchanting","555",true),{count:1,voted:true});
 const reloaded=client(api,{storage:s,crypto,fetcher});assert.deepEqual((await reloaded.read())["Enchanting:555"],{count:1,voted:true});
 const other=client(api,{storage:store(),crypto,fetcher});assert.deepEqual((await other.read())["Enchanting:555"],{count:1,voted:false});
 assert.deepEqual(await reloaded.set("Enchanting","555",false),{count:0,voted:false});
});


test("read and health requests share an IP-based budget, independent of write limits",async()=>{
 const {call,DB}=await fixture(20,100,2);
 assert.equal((await call("/health",{id:null})).status,200);
 assert.equal((await call("/votes",{id:null})).status,200);
 let prepares=0;const prepare=DB.prepare;DB.prepare=(...args)=>{prepares++;return prepare(...args);};
 const blocked=await call("/votes",{id:b});assert.equal(blocked.status,429);
 assert.equal(blocked.headers.get("Retry-After"),"60");
 assert.equal((await call("/health",{id:null})).status,429);
 assert.equal(prepares,0);
 assert.equal((await call("/votes",{id:null,ip:"192.0.2.2"})).status,200);
 assert.equal((await call("/vote",{method:"PUT",body:vote()})).status,200);
 assert.equal((await call("/votes",{id:null,ip:null})).status,403);
 assert.equal((await call("/health",{ip:null})).status,403);
});

test("cached totals are reused but never include IDs, hashes or personalization",async()=>{
 const {call,DB,cache}=await fixture();
 await call("/vote",{method:"PUT",body:vote()});
 let scans=0;const prepare=DB.prepare;DB.prepare=sql=>{if(sql.includes("GROUP BY"))scans++;return prepare(sql);};
 let r=await call("/votes",{id:a});
 assert.deepEqual((await r.json()).votes["Enchanting:555"],{count:1,voted:true});
 assert.equal(r.headers.get("Cache-Control"),"no-store");
 r=await call("/votes",{id:b});
 assert.deepEqual((await r.json()).votes["Enchanting:555"],{count:1,voted:false});
 assert.equal(scans,1);
 const entry=[...cache.entries.values()][0];
 assert.equal(entry.response.headers.get("Cache-Control"),"public, max-age=30");
 assert.deepEqual(await entry.response.clone().json(),[{profession:"Enchanting",recipe_id:"555",count:1}]);
 cache.advance(30_001);await call("/votes",{id:null});assert.equal(scans,2);
 await call("/vote",{method:"PUT",id:b,body:vote()});assert.equal(cache.entries.size,0);
 assert.deepEqual((await (await call("/votes",{id:null})).json()).votes["Enchanting:555"],{count:2,voted:false});
});

test("even with stale remote-edge totals, own vote and count are read freshly",async()=>{
 const {call,DB}=await fixture();
 await call("/votes",{id:null});
 const hash=require("node:crypto").createHash("sha256").update(a).digest("hex");
 DB.db.prepare("INSERT INTO votes VALUES (?,?,?)").run("Enchanting","555",hash);
 assert.deepEqual((await (await call("/votes",{id:a})).json()).votes["Enchanting:555"],{count:1,voted:true});
 assert.deepEqual((await (await call("/votes",{id:b})).json()).votes,{});
 DB.db.prepare("DELETE FROM votes WHERE voter_hash=?").run(hash);
 assert.deepEqual((await (await call("/votes",{id:a})).json()).votes,{});
});

test("health query is bounded and voter lookup has its own index",async()=>{
 const {call,DB}=await fixture();
 const queries=[];const prepare=DB.prepare;DB.prepare=sql=>{queries.push(sql);return prepare(sql);};
 assert.equal((await call("/health",{id:null})).status,200);
 assert.deepEqual(queries,["SELECT 1 AS ok FROM votes LIMIT 1"]);
 const plan=DB.db.prepare("EXPLAIN QUERY PLAN SELECT profession, recipe_id FROM votes WHERE voter_hash=?").all("x".repeat(64));
 assert.ok(plan.some(row=>row.detail.includes("votes_by_voter")));
});

test("cache failures do not break reads or confirmed writes",async()=>{
 const {call,cache}=await fixture();
 cache.match=cache.put=cache.delete=async()=>{throw Error("Unavailable");};
 assert.equal((await call("/vote",{method:"PUT",body:vote()})).status,200);
 assert.deepEqual((await (await call("/votes")).json()).votes["Enchanting:555"],{count:1,voted:true});
});
