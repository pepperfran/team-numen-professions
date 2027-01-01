#!/usr/bin/env python3
"""Classify missing recipes conservatively. Never delete recipe or vote records.
Reads public community data only, without credentials or executing addon code.
"""
import argparse
import concurrent.futures
import csv
import io
import json
import os
import re
import sys
import time
from datetime import datetime, timezone
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import quote
from urllib.request import HTTPRedirectHandler, Request, build_opener

PROFESSIONS = ("Enchanting", "Engineering", "Alchemy", "Blacksmithing", "Leatherworking", "Tailoring", "Cooking")
ATT_REPO = "ATTWoWAddon/AllTheThings"
QUESTIE_REPO = "Questie/QuestieDB"
BUILD = "1.60.1.71619"  # Must match the Blizzard Spell-ID mapping build.
ATT_ROOT = ".contrib/.db/forever/"
TRACE_PATH = "src/corrections/Forever/traces/foreverItemTraces.lua"
ID = re.compile(r"[1-9][0-9]{0,9}\Z")
SHA = re.compile(r"[0-9a-f]{40}\Z")

class AvailabilityError(Exception):
    pass

class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None

def fetch(url, limit):
    for attempt in range(3):
        try:
            request = Request(url, headers={"User-Agent":"Team-nuMen-Professions/1.0", "Accept":"*/*"})
            with build_opener(NoRedirect()).open(request, timeout=30) as resp:
                data = resp.read(limit + 1)
            if not data or len(data) > limit:
                raise AvailabilityError("Empty or oversized availability source.")
            return data
        except HTTPError as exc:
            if (exc.code == 429 or 500 <= exc.code < 600) and attempt < 2:
                time.sleep(2**attempt)
                continue
            raise AvailabilityError(f"Availability source HTTP {exc.code}.") from None
        except (URLError, TimeoutError, OSError):
            if attempt < 2:
                time.sleep(2**attempt)
                continue
            raise AvailabilityError("Availability source unavailable.") from None
    raise AvailabilityError("Availability source unavailable.")

def resolve_commit(repo):
    obj = json.loads(fetch(f"https://api.github.com/repos/{repo}/commits/master", 2_000_000))
    sha = obj.get("sha")
    if not isinstance(sha, str) or not SHA.fullmatch(sha):
        raise AvailabilityError("Invalid source revision.")
    return sha

def raw_file(repo, revision, path, limit):
    if not SHA.fullmatch(revision):
        raise AvailabilityError("Invalid source revision.")
    return fetch(f"https://raw.githubusercontent.com/{repo}/{revision}/{quote(path, safe='/')}", limit)

def parse_att(text, profession):
    """Only numeric Spell IDs in explicit UNRELEASED blocks can hide a recipe.
    Ignore old Missing DB lists and unknown blocks; support repeated spec blocks.
    Active numeric mappings are positive evidence even when another version is unreleased.
    """
    header = f"GetRecipeHelperForProfession({profession.upper()})"
    if header not in text or len(text) > 500_000:
        raise AvailabilityError("Unexpected AllTheThings profession file.")
    active, unreleased, teaching = set(), set(), {}
    in_comment, flagged = False, False
    for line in text.splitlines():
        line = line.strip()
        if line == "--[[":
            if in_comment:
                raise AvailabilityError("Nested AllTheThings comment block.")
            in_comment, flagged = True, False
            continue
        if line == "--]]":
            if not in_comment:
                raise AvailabilityError("Unbalanced AllTheThings comment block.")
            in_comment, flagged = False, False
            continue
        if line == "--- UNRELEASED CONTENT ---":
            if not in_comment:
                raise AvailabilityError("Unreleased marker outside a comment block.")
            flagged = True
            continue
        if line.startswith("--- UNKNOWN"):
            flagged = False
        # Exact two numeric arguments; optional specialization arguments are ignored.
        m = re.match(r"^i\(\s*(\d+)\s*,\s*(\d+)\s*(?:,\s*[^()]+)?\)\s*[,;]?(?:\s*--.*)?$", line)
        if not m:
            # Explicit one-argument recipe spell in an unreleased block.
            r = re.match(r"^r\(\s*(\d+)\s*\)\s*[,;]?(?:\s*--.*)?$", line)
            if in_comment and flagged and r and int(r[1]) > 0:
                unreleased.add(r[1])
            continue
        item, spell = m.groups()
        if not ID.fullmatch(spell) or int(spell)>2147483647:
            continue
        if not in_comment:
            active.add(spell)
        elif flagged:
            unreleased.add(spell)
        else:
            continue
        if ID.fullmatch(item) and int(item)<=2147483647:
            teaching.setdefault(spell,set()).add(item)
    if in_comment or len(active)<20:
        raise AvailabilityError("Incomplete AllTheThings profession source.")
    return active, unreleased, teaching

def parse_teaching(effects, links):
    """Use only the Learn trigger (6) and exact item-to-effect links from the client."""
    e = csv.DictReader(io.StringIO(effects))
    if not {"ID","SpellID","TriggerType"}.issubset(e.fieldnames or []):
        raise AvailabilityError("Unexpected ItemEffect schema.")
    learned = {}
    for row in e:
        if row["TriggerType"] == "6" and ID.fullmatch(row["ID"] or "") and ID.fullmatch(row["SpellID"] or ""):
            if row["ID"] in learned and learned[row["ID"]]!=row["SpellID"]:
                raise AvailabilityError("Conflicting teaching effects.")
            learned[row["ID"]]=row["SpellID"]
    t = csv.DictReader(io.StringIO(links))
    if not {"ItemID","ItemEffectID"}.issubset(t.fieldnames or []):
        raise AvailabilityError("Unexpected ItemXItemEffect schema.")
    association = {}
    for row in t:
        spell=learned.get(row["ItemEffectID"])
        if spell and ID.fullmatch(row["ItemID"] or ""):
            association.setdefault(spell,set()).add(row["ItemID"])
    if len(association)<100:
        raise AvailabilityError("Incomplete teaching item mapping.")
    return association

def parse_trace(text):
    """Only actual source-bearing Questie trace corrections, not inherited Classic rows.
    A name/tooltip observation alone is not a confirmed acquisition source.
    """
    if "Generated by QuestieTrace extract" not in text or "ForeverItemTraces:Load()" not in text:
        raise AvailabilityError("Unexpected Questie trace source.")
    blocks = re.findall(r"^        \[(\d+)\] = \{[^\n]*\n(.*?)^        \},?\s*$", text, re.M | re.S)
    if len(blocks) < 100:
        raise AvailabilityError("Incomplete Questie trace source.")
    return {item for item,body in blocks if re.search(
        r"\[itemKeys\.(?:npcDrops_add|objectDrops_add|itemDrops|vendors_add|questRewards)\]\s*=\s*\{\s*[1-9]\d*",body)}

def duplicate_safe_json(text):
    def pairs(xs):
        result={}
        for k,v in xs:
            if k in result:
                raise AvailabilityError("Duplicate JSON key in availability input.")
            result[k]=v
        return result
    return json.loads(text, object_pairs_hook=pairs)

def load_overrides(path):
    data=duplicate_safe_json(path.read_text(encoding="utf-8"))
    if not isinstance(data,dict) or set(data)!={"schema","professions"} or data["schema"]!=1 or not isinstance(data["professions"],dict) or set(data["professions"])!=set(PROFESSIONS):
        raise AvailabilityError("Invalid recipe overrides schema.")
    for profession, entries in data["professions"].items():
        if not isinstance(entries,dict) or len(entries)>5000:
            raise AvailabilityError("Invalid override profession.")
        for spell,entry in entries.items():
            if not ID.fullmatch(spell) or int(spell)>2147483647 or not isinstance(entry,dict) or set(entry)!={"action","reason"} or entry["action"] not in ("show","hide") or not isinstance(entry["reason"],str) or not entry["reason"].strip() or len(entry["reason"])>300 or any(ord(x)<32 for x in entry["reason"]):
                raise AvailabilityError(f"Invalid override in {profession}.")
    return data["professions"]

def fetch_sources():
    # Resolve each repository once; all downloads from that repository share one revision.
    att,questie=resolve_commit(ATT_REPO),resolve_commit(QUESTIE_REPO)
    jobs={p:(ATT_REPO,att,ATT_ROOT+"profession db/"+p.lower()+".lua",500_000) for p in PROFESSIONS}
    jobs.update({
        "effects":(ATT_REPO,att,ATT_ROOT+".config/.wago/ItemEffect."+BUILD+".csv",4_000_000),
        "links":(ATT_REPO,att,ATT_ROOT+".config/.wago/ItemXItemEffect."+BUILD+".csv",4_000_000),
        "traces":(QUESTIE_REPO,questie,TRACE_PATH,8_000_000)})
    with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
        result=dict(zip(jobs,pool.map(lambda job:raw_file(*job).decode("utf-8-sig"),jobs.values())))
    return parse_sources(result),{"AllTheThings":att,"QuestieDB":questie,"mappingBuild":BUILD}

def parse_sources(raw):
    return ({p:parse_att(raw[p],p) for p in PROFESSIONS},
            parse_teaching(raw["effects"],raw["links"]),parse_trace(raw["traces"]))

def classify(candidate, overrides, sources, revisions):
    if candidate.get("schema")!=2 or candidate.get("guild")!="Team nuMen" or not isinstance(candidate.get("professions"),list) or len(candidate["professions"])!=len(PROFESSIONS) or {p.get("profession") for p in candidate["professions"]}!=set(PROFESSIONS):
        raise AvailabilityError("Expected complete multi-profession catalogue.")
    att,teaching,traced=sources
    report={"schema":1,"generatedAt":datetime.now(timezone.utc).isoformat(timespec="seconds"),"sources":revisions,"professions":{}}
    for entry in candidate["professions"]:
        p=entry["profession"]
        if entry.get("sync",{}).get("mappingBuild",BUILD)!=BUILD:
            raise AvailabilityError("Availability mapping build does not match the synchronization build.")
        active,unreleased,att_items=att[p]
        manual=overrides[p]
        known={str(r["id"]) for c in entry["characters"] for r in c["recipes"]}
        missing=entry["missingRecipes"]
        seen=set()
        records=[]
        for r in missing:
            spell=str(r["id"])
            if not ID.fullmatch(spell) or spell in seen or spell in known:
                raise AvailabilityError("Invalid missing recipe ID.")
            seen.add(spell)
            evidence_items=(teaching.get(spell,set())|att_items.get(spell,set())) & traced
            positive=(spell in active or bool(evidence_items))
            explicit=spell in unreleased
            if spell in manual:
                status="hidden" if manual[spell]["action"]=="hide" else "available"
                reason="manual_"+manual[spell]["action"]
            elif positive:
                status="available"
                reason="questie_observed_source" if evidence_items else "att_active_mapping"
            elif explicit:
                status="hidden"
                reason="att_explicit_unreleased"
            else:
                status="unverified"
                reason="no_confirmed_source"
            r["availability"]=status
            records.append({"id":spell,"name":r["name"],"status":status,"reason":reason,
                "attActive":spell in active,"attUnreleased":explicit,"questieObservedItemIds":sorted(evidence_items,key=int),
                **({"manualReason":manual[spell]["reason"]} if spell in manual else {})})
        report["professions"][p]={
            "total":len(records),"visible":sum(r["status"]!="hidden" for r in records),
            "hidden":sum(r["status"]=="hidden" for r in records),"unverified":sum(r["status"]=="unverified" for r in records),
            "records":records,"ignoredOverrides":[{"id":s,"reason":"already_known" if s in known else "not_in_current_catalogue"} for s in sorted(set(manual)-seen,key=int)]}
    return report

def safe_md(value):
    # Prevent any external recipe names or overrides from injecting Markdown/HTML.
    return str(value).replace("&","&amp;").replace("<","&lt;").replace(">","&gt;").replace("|","&#124;").replace("\n"," ").replace("\r"," ").replace("[","&#91;").replace("]","&#93;").replace("`","&#96;")

def markdown(report):
    result=["# Missing recipe cleanup report","",f"Generated: {report['generatedAt']}","",
        "Hidden from default Missing view and voting; still available under Show hidden. Unknowns remain visible.","",
        "Sources (exact revisions):",*[f"- {safe_md(k)}: `{safe_md(v)}`" for k,v in report["sources"].items()],"",
        "| Profession | Candidates | Visible | Hidden | Unverified (visible) |","|---|---:|---:|---:|---:|"]
    for p,s in report["professions"].items():
        result.append(f"| {p} | {s['total']} | {s['visible']} | {s['hidden']} | {s['unverified']} |")
    for p,s in report["professions"].items():
        result.extend(["",f"## {p} — {s['hidden']} hidden",""])
        hidden=[r for r in s["records"] if r["status"]=="hidden"]
        if not hidden:
            result.append("None.")
        else:
            result.extend(["| Spell ID | Recipe | Reason |","|---:|---|---|"])
            result.extend(f"| {r['id']} | {safe_md(r['name'])} | {safe_md(r.get('manualReason',r['reason']))} |" for r in hidden)
        if s["ignoredOverrides"]:
            result.extend(["","Overrides without a current missing recipe: "+", ".join(f"{r['id']} ({r['reason']})" for r in s["ignoredOverrides"])])
    return "\n".join(result)+"\n"

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--candidate",required=True,type=Path)
    parser.add_argument("--report-dir",required=True,type=Path)
    parser.add_argument("--overrides",type=Path,default=Path(__file__).resolve().parents[1]/"data"/"recipe-overrides.json")
    args=parser.parse_args()
    overrides=load_overrides(args.overrides)
    candidate=duplicate_safe_json(args.candidate.read_text(encoding="utf-8"))
    sources,revisions=fetch_sources()
    report=classify(candidate,overrides,sources,revisions)
    args.report_dir.mkdir(parents=True,exist_ok=True)
    (args.report_dir/"recipe-cleanup.json").write_text(json.dumps(report,ensure_ascii=False,indent=2)+"\n",encoding="utf-8")
    summary=markdown(report)
    (args.report_dir/"recipe-cleanup.md").write_text(summary,encoding="utf-8")
    # Only update the candidate after all source validation and reporting succeed.
    temp=args.candidate.with_suffix(".classified.tmp")
    temp.write_text(json.dumps(candidate,ensure_ascii=False,separators=(",",":"))+"\n",encoding="utf-8")
    temp.replace(args.candidate)
    print(summary)
    if os.environ.get("GITHUB_STEP_SUMMARY"):
        with open(os.environ["GITHUB_STEP_SUMMARY"],"a",encoding="utf-8") as file:
            file.write(summary)

if __name__=="__main__":
    try:
        main()
    except Exception as e:
        print("Recipe availability validation failed; existing site not replaced. "+(str(e) if isinstance(e,AvailabilityError) else ""),file=sys.stderr)
        sys.exit(1)
