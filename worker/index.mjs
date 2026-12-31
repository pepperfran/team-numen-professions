const ORIGIN = "https://pepperfran.github.io";
const CATALOG = ORIGIN + "/team-numen-professions/data/missing-vote-ids.json";
const PROFESSIONS = ["Enchanting","Engineering","Alchemy","Blacksmithing","Leatherworking","Tailoring","Cooking"];
const validId = id => typeof id === "string" && /^[1-9][0-9]{0,15}$/.test(id) && Number.isSafeInteger(Number(id));
const validVoter = id => typeof id === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id);
const key = (profession, id) => profession + ":" + id;
async function hash(id) {
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(id))), n=>n.toString(16).padStart(2,"0")).join("");
}
function reply(status, body, extra={}) {
  return new Response(body===null?null:JSON.stringify(body),{status,headers:{
    "Content-Type":"application/json","Access-Control-Allow-Origin":ORIGIN,
    "Access-Control-Allow-Methods":"GET, PUT, OPTIONS","Access-Control-Allow-Headers":"Content-Type, X-Voter-ID",
    "Vary":"Origin","Cache-Control":"no-store","X-Content-Type-Options":"nosniff",...extra
  }});
}
const err = (status,message,extra) => reply(status,{error:message},extra);
const limited = () => err(429,"Too many votes. Please try again in a minute.",{"Retry-After":"60"});
const READ_CACHE_KEY = "https://team-numen-votes.nyktiqt.workers.dev/__aggregate-cache-v1";
const READ_CACHE_TTL = 30;
const readLimited = () => err(429,"Too many requests. Please try again in a minute.",{"Retry-After":"60"});
// The fixed cache key is independent of request headers, URLs and voter identities.
// Only public recipe totals enter the edge cache; all API responses remain no-store.
async function aggregateCounts(db, cache) {
  try {
    const hit=await cache?.match(READ_CACHE_KEY);
    if(hit) return await hit.json();
  } catch { /* Cache is an optimization, never a dependency. */ }
  const {results}=await db.prepare("SELECT profession, recipe_id, COUNT(*) AS count FROM votes GROUP BY profession, recipe_id").all();
  try {
    await cache?.put(READ_CACHE_KEY,new Response(JSON.stringify(results),{headers:{
      "Content-Type":"application/json","Cache-Control":"public, max-age="+READ_CACHE_TTL
    }}));
  } catch { /* A cache outage must not prevent voting. */ }
  return results;
}
async function invalidateCounts(cache) {
  try { await cache?.delete(READ_CACHE_KEY); } catch { /* Other edge locations expire after TTL. */ }
}
let cached, pending;
async function catalog(fetcher=fetch,now=Date.now()) {
  if(cached && cached.until > now) return cached.keys;
  if(!pending) pending=(async()=>{
    const r=await fetcher(CATALOG,{headers:{"Cache-Control":"no-cache"},cf:{cacheTtl:0}});
    if(!r.ok) throw Error("Catalogue unavailable");
    const j=await r.json();
    if(j?.schema!==1 || !j.professions || Object.keys(j.professions).length!==PROFESSIONS.length) throw Error("Invalid catalogue");
    // A validated build publishes only ID arrays for all seven professions.
    const keys=new Set();
    for(const p of PROFESSIONS){
      const ids=j.professions[p];
      if(!Array.isArray(ids)||ids.length>5000||!ids.every(validId)) throw Error("Invalid catalogue");
      for(const id of ids) keys.add(key(p,id));
    }
    cached={keys,until:now+60_000};
    return keys;
  })().finally(()=>{pending=null;});
  return pending;
}
async function smallJSON(request) {
  if(!/^application\/json(?:\s*;|$)/i.test(request.headers.get("Content-Type")||"")) throw Error("Expected JSON");
  if(Number(request.headers.get("Content-Length"))>1024 || !request.body) throw Error("Invalid body");
  const reader=request.body.getReader(), chunks=[];
  let size=0;
  try {
    while(true){
      const {done,value}=await reader.read();
      if(done) break;
      size+=value.byteLength;
      if(size>1024){await reader.cancel();throw Error("Body too large");}
      chunks.push(value);
    }
    const bytes=new Uint8Array(size);
    let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length;}
    return JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes));
  } finally {reader.releaseLock();}
}
export function createHandler({getCatalog=catalog,getCache=()=>globalThis.caches?.default}={}) {
  return async function handle(request,env) {
    const url=new URL(request.url);
    const origin=request.headers.get("Origin");
    if(origin && origin!==ORIGIN) return err(403,"Origin not allowed.");
    if(request.method==="OPTIONS") return reply(204,null,{"Access-Control-Max-Age":"600"});
    if(!["/votes","/vote","/health"].includes(url.pathname)) return err(404,"Not found.");
    if(url.search) return err(400,"Unexpected query.");
    const voter=request.headers.get("X-Voter-ID");
    if(voter!==null&&!validVoter(voter)) return err(400,"Invalid browser ID.");
    try {
      if(request.method==="GET" && ["/votes","/health"].includes(url.pathname)) {
        const ip=request.headers.get("CF-Connecting-IP");
        if(!ip) return err(403,"Network unavailable.");
        if(!(await env.READ_LIMIT.limit({key:ip})).success) return readLimited();
        if(url.pathname==="/health"){
          if(!env.NETWORK_LIMIT || !env.BROWSER_LIMIT) throw Error("Missing rate limiter");
          // Verify that the table is readable, even when empty, without counting every vote.
          await env.DB.prepare("SELECT 1 AS ok FROM votes LIMIT 1").first();
          return reply(200,{ok:true});
        }
        const keys=await getCatalog();
        const results=await aggregateCounts(env.DB,getCache());
        const votes={};
        for(const r of results) if(keys.has(key(r.profession,r.recipe_id))) votes[key(r.profession,r.recipe_id)]={count:r.count,voted:false};
        // Read a voter's membership directly with a secondary index. For their own
        // voted recipes, use fresh totals too, even if a different colo has stale totals.
        if(voter){
          const voterHash=await hash(voter);
          const {results:own}=await env.DB.prepare("SELECT v.profession, v.recipe_id, (SELECT COUNT(*) FROM votes AS x WHERE x.profession=v.profession AND x.recipe_id=v.recipe_id) AS count FROM votes AS v WHERE v.voter_hash=?").bind(voterHash).all();
          for(const r of own) if(keys.has(key(r.profession,r.recipe_id))) votes[key(r.profession,r.recipe_id)]={count:r.count,voted:true};
        }
        return reply(200,{votes});
      }
      if(url.pathname!=="/vote"||request.method!=="PUT") return err(405,"Method not allowed.");
      if(origin!==ORIGIN || !voter) return err(403,"Browser ID and site origin required.");
      const ip=request.headers.get("CF-Connecting-IP");
      // Cloudflare supplies this header. No IP or raw browser token is stored in D1.
      if(!ip) return err(403,"Network unavailable.");
      if(!(await env.NETWORK_LIMIT.limit({key:ip})).success) return limited();
      const voterHash=await hash(voter);
      if(!(await env.BROWSER_LIMIT.limit({key:voterHash})).success) return limited();
      let body;
      try{body=await smallJSON(request);}catch{return err(400,"Invalid vote request.");}
      const {profession,id,voted}=body||{};
      if(!PROFESSIONS.includes(profession)||!validId(id)||typeof voted!=="boolean") return err(400,"Invalid recipe or vote.");
      const keys=await getCatalog();
      if(!keys.has(key(profession,id))) return err(409,"This recipe is no longer on the missing list. Reload the page.");
      const sql=voted?"INSERT INTO votes (profession,recipe_id,voter_hash) VALUES (?,?,?) ON CONFLICT DO NOTHING":"DELETE FROM votes WHERE profession=? AND recipe_id=? AND voter_hash=?";
      // Both the update and the resulting total are in one atomic D1 batch.
      const [, result]=await env.DB.batch([
        env.DB.prepare(sql).bind(profession,id,voterHash),
        env.DB.prepare("SELECT COUNT(*) AS count, COALESCE(MAX(voter_hash = ?),0) AS voted FROM votes WHERE profession=? AND recipe_id=?").bind(voterHash,profession,id)
      ]);
      const row=result.results[0];
      await invalidateCounts(getCache());
      return reply(200,{key:key(profession,id),count:row.count,voted:Boolean(row.voted)});
    } catch {return err(503,"Voting temporarily unavailable. Please try again.");}
  };
}
export default {fetch:createHandler()};
