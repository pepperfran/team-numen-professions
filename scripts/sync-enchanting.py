#!/usr/bin/env python3
"""Read only public Blizzard Forever professions; emit one validated candidate.
No guild roster, access tokens, raw API payloads or account data are published."""
import argparse
import base64
import csv
import io
import json
import os
import re
import sys
import time
import unicodedata
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import quote, urlencode
from urllib.request import HTTPRedirectHandler, Request, build_opener

REGION = "eu"
GUILD = "Team nuMen"
GUILD_SLUG = "team-numen"
BUILD = "1.60.1.71619"
API = "https://eu.api.blizzard.com"
MAPPING_URL = "https://wago.tools/db2/SkillLineAbility/csv?build=" + BUILD + "&format=csv"
MAX_ROSTER = 2000
WORKERS = 8
PROFESSIONS = {"Enchanting": 333, "Engineering": 202, "Alchemy": 171, "Blacksmithing": 164, "Leatherworking": 165, "Tailoring": 197, "Cooking": 185}

class SyncError(Exception):
    pass

class APIStatus(SyncError):
    def __init__(self, status, stage):
        self.status = status
        super().__init__(f"{stage}: HTTP {status}.")

class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None

def now():
    return datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")

def positive(value):
    return type(value) is int and 0 < value <= 2147483647

def nonnegative(value):
    return type(value) is int and 0 <= value <= 10000

def name(value):
    if isinstance(value, dict):
        value = value.get("en_US", value.get("en_GB", ""))
    return value.strip() if isinstance(value, str) else ""

def key(value):
    return " ".join(unicodedata.normalize("NFKC", name(value)).casefold().split())

def slug_ok(value):
    return isinstance(value, str) and len(value) <= 100 and bool(re.fullmatch(r"[^\W\d_]+-[^\W\d_]+", value, re.UNICODE))

def get_bytes(url, stage, *, headers=None, body=None, max_bytes=8_000_000, attempts=3):
    request_headers = {"User-Agent": "Team-nuMen-Professions/1.0", "Accept": "application/json"}
    request_headers.update(headers or {})
    for attempt in range(attempts):
        try:
            opener = build_opener(NoRedirect())
            with opener.open(Request(url, data=body, headers=request_headers), timeout=25) as response:
                data = response.read(max_bytes + 1)
                if len(data) > max_bytes:
                    raise SyncError(stage + ": response exceeds size limit.")
                return data
        except HTTPError as exc:
            status = exc.code
            if (status == 429 or 500 <= status < 600) and attempt + 1 < attempts:
                wait = exc.headers.get("Retry-After", "")
                delay = min(30, max(2 ** attempt, int(wait))) if wait.isdigit() else 2 ** attempt
                time.sleep(delay)
                continue
            raise APIStatus(status, stage) from None
        except (URLError, TimeoutError, OSError):
            if attempt + 1 < attempts:
                time.sleep(2 ** attempt)
                continue
            raise SyncError(stage + ": network error or timeout.") from None
    raise SyncError(stage + ": retry limit reached.")

def json_payload(raw, stage):
    try:
        obj = json.loads(raw)
    except (ValueError, UnicodeError):
        raise SyncError(stage + ": malformed JSON.") from None
    if not isinstance(obj, dict):
        raise SyncError(stage + ": expected an object.")
    return obj

class Blizzard:
    def __init__(self, client_id, secret):
        if not client_id or not secret:
            raise SyncError("Missing BLIZZARD_CLIENT_ID or BLIZZARD_CLIENT_SECRET.")
        auth = base64.b64encode((client_id + ":" + secret).encode()).decode()
        token = json_payload(get_bytes("https://oauth.battle.net/token", "OAuth",
            headers={"Authorization": "Basic " + auth, "Content-Type": "application/x-www-form-urlencoded"},
            body=b"grant_type=client_credentials", max_bytes=65536), "OAuth").get("access_token")
        if not isinstance(token, str) or not token or "\r" in token or "\n" in token:
            raise SyncError("Missing access token in OAuth response.")
        self._token = token

    def get(self, endpoint, namespace="profile", stage="Blizzard API"):
        url = API + endpoint + "?" + urlencode({"namespace": namespace + "-forever-" + REGION, "locale": "en_US"})
        return json_payload(get_bytes(url, stage,
            headers={"Authorization": "Bearer " + self._token}), stage)

def parse_map(data):
    try:
        table = csv.DictReader(io.StringIO(data.decode("utf-8-sig"), newline=""))
        if not table.fieldnames or table.fieldnames.count("ID") != 1 or table.fieldnames.count("Spell") != 1:
            raise ValueError()
        result = {}
        seen = set()
        for row in table:
            if len(seen) > 100000 or None in row or not row["ID"].isdigit() or not row["Spell"].isdigit():
                raise ValueError()
            rid, sid = int(row["ID"]), int(row["Spell"])
            if not positive(rid) or rid in seen:
                raise ValueError()
            seen.add(rid)
            if positive(sid):
                result[rid] = sid
        if not result:
            raise ValueError()
        return result
    except (ValueError, KeyError, TypeError, AttributeError, UnicodeError, csv.Error):
        raise SyncError("Unsupported SkillLineAbility CSV; no ID mapping imported.") from None

def fetch_mapping():
    return parse_map(get_bytes(MAPPING_URL, "SkillLineAbility map",
        headers={"Accept": "text/csv"}, max_bytes=20_000_000, attempts=2))

def parse_roster(guild, roster):
    if key(guild.get("name")) != key(GUILD):
        raise SyncError("Guild identity did not match Team nuMen.")
    members = roster.get("members")
    if not isinstance(members, list) or not 1 <= len(members) <= MAX_ROSTER:
        raise SyncError("Guild roster is missing, empty or exceeds size limit.")
    seen = set()
    parsed = []
    for member in members:
        c = member.get("character") if isinstance(member, dict) else None
        if not isinstance(c, dict):
            raise SyncError("Guild roster contains an invalid member.")
        slug = c.get("slug")
        first, last = name(c.get("name")), name(c.get("surname"))
        if not slug_ok(slug) or not first or not last:
            raise SyncError("Guild roster contains a missing or invalid character identity.")
        slug = slug.casefold()
        if slug in seen:
            raise SyncError("Duplicate roster character.")
        seen.add(slug)
        full = first if key(first).endswith(" " + key(last)) else first + " " + last
        if not full or len(full) > 100 or any(ord(x) < 32 or x in "<>" for x in full):
            raise SyncError("Invalid public character name.")
        parsed.append({"slug": slug, "character": full, "level": c.get("level")})
    return parsed

def read_profession(payload, profession):
    if profession not in PROFESSIONS:
        raise SyncError("Unsupported profession.")
    if not isinstance(payload, dict):
        raise SyncError("Unexpected profession response.")
    groups = [payload.get("primaries", []), payload.get("secondaries", [])]
    if any(not isinstance(g, list) for g in groups):
        raise SyncError("Unsupported profession lists.")
    # Both omitted is a valid no-professions response only if the profile ID is present.
    if "primaries" not in payload and "secondaries" not in payload and not isinstance(payload.get("character"), dict):
        raise SyncError("Incomplete profession response.")
    professions = groups[0] + groups[1]
    matches = [p for p in professions if isinstance(p, dict) and isinstance(p.get("profession"), dict) and
        (p["profession"].get("id") == PROFESSIONS[profession] or key(p["profession"].get("name")) == key(profession))]
    if not matches:
        return None
    if len(matches) != 1:
        raise SyncError("Multiple " + profession + " records.")
    p = matches[0]
    tiers = p.get("tiers")
    if tiers is None or tiers == []:
        tiers = [p]
    if not isinstance(tiers, list) or len(tiers) > 20:
        raise SyncError("Unsupported " + profession + " tiers.")
    skill, cap, recipes = 0, 0, {}
    for tier in tiers:
        if not isinstance(tier, dict):
            raise SyncError("Invalid " + profession + " tier.")
        sk, mx = tier.get("skill_points", p.get("skill_points")), tier.get("max_skill_points", p.get("max_skill_points"))
        if not nonnegative(sk) or not nonnegative(mx) or sk > mx:
            raise SyncError("Incomplete " + profession + " skill.")
        skill, cap = max(skill, sk), max(cap, mx)
        learned = tier.get("known_recipes")
        if not isinstance(learned, list) or len(learned) > 3000:
            raise SyncError("Missing or invalid known_recipes array.")
        for recipe in learned:
            if not isinstance(recipe, dict) or not positive(recipe.get("id")) or not name(recipe.get("name")):
                raise SyncError("Invalid learned recipe.")
            rid, label = recipe["id"], name(recipe["name"])
            if rid in recipes and key(recipes[rid]) != key(label):
                raise SyncError("Conflicting API recipe names.")
            recipes[rid] = label
    return {"skill": skill, "maxSkill": cap, "recipes": recipes}

def read_enchanting(payload):
    return read_profession(payload, "Enchanting")

def unique_names(recipes):
    groups = {}
    for rid, label in recipes:
        groups.setdefault(key(label), []).append(rid)
    return {k: v[0] for k, v in groups.items() if k and len(v) == 1}

def check_mapping(anchor, manual, mapping):
    api = unique_names(anchor["recipes"].items())
    addon = unique_names((int(r["id"]), r["name"]) for r in manual["recipes"])
    common = set(api) & set(addon)
    if len(common) < 10:
        raise SyncError("Not enough overlapping Pepper Fran recipes to verify mapping.")
    verified = sum(mapping.get(api[k]) == addon[k] for k in common)
    conflict = sum(api[k] in mapping and mapping[api[k]] != addon[k] for k in common)
    if conflict or verified != len(common):
        raise SyncError(f"ID mapping validation failed: {verified}/{len(common)} exact matches; {conflict} mismatches.")
    return verified

def static_mapping_reference(client,mapping,manual):
    wanted = unique_names((int(r["id"]),r["name"]) for r in manual["recipes"])
    spell_ids = set(wanted.values())
    candidates = [(rid,sid) for rid,sid in sorted(mapping.items()) if sid in spell_ids][:120]
    confirmed = {}
    for rid,sid in candidates:
        try:
            detail=client.get("/data/wow/recipe/"+str(rid),"static","Mapping reference")
        except APIStatus as err:
            if err.status == 404:
                continue
            raise
        label=name(detail.get("name"))
        if detail.get("id")==rid and key(label) in wanted and wanted[key(label)]==sid:
            confirmed[rid]=label
        if len(unique_names(confirmed.items())) >= 10:
            break
    return confirmed

def material_list(detail):
    rows = detail.get("reagents")
    if not isinstance(rows, list) or len(rows) > 100:
        return None
    result = []
    for row in rows:
        reagent = row.get("reagent") if isinstance(row, dict) else None
        qty = row.get("quantity") if isinstance(row, dict) else None
        if not isinstance(reagent, dict) or not positive(reagent.get("id")) or not positive(qty) or qty > 10000:
            return None
        result.append({"id": reagent["id"], "name": name(reagent.get("name")) or f"Item #{reagent['id']}", "quantity": qty, "alternatives": []})
    return result

def category_for(label, profession="Enchanting"):
    l = label.casefold()
    if profession == "Engineering":
        # Conservative browsing categories, not authoritative in-game categories.
        patterns = [
            (r"\b(bomb|bombs|dynamite|grenade|grenades|sapper|explosive|charge|rocket cluster|firework)\b", "Explosives"),
            (r"\b(scope|scopes)\b", "Scopes"),
            (r"\b(bullet|bullets|shot|shells|ammo|ammunition|cartridge)\b", "Ammunition"),
            (r"\b(goggles|monocle|spectacles|shades|helmet|helm)\b", "Goggles & helmets"),
            (r"\b(musket|rifle|blunderbuss|shotgun|gun|repeater|boomstick)\b", "Weapons"),
            (r"\b(blasting powder|tube|tubes|casing|casings|frame|framework|trigger|trigger(s)?|gear|gears|spring|springs|wiring|fuse|barrel|modulator|power core|circuit|transformer|bolts|regulator|copper wire)\b", "Components"),
            (r"\b(repair bot|repairbot|jumper cables|defibrillator)\b", "Utility devices"),
            (r"\b(squirrel|dragonling|pet|mechanical chicken|mechanical yeti)\b", "Companions"),
            (r"\b(net|net-o-matic|reflector|deflector|discombobulator|recombobulator|death ray|shrink ray|mind control|rocket boots|parachute|teleporter|transporter|target dummy|alarm-o-bot|battle chicken|mortar|remote|dispenser|generator|cloaking|invisibility|trinket|homing device|belt|poultryizer)\b", "Devices & equipment"),
        ]
        for pattern, category in patterns:
            if re.search(pattern, l):
                return category
        return "Other"
    if profession == "Alchemy":
        for pattern, category in [
            (r"\b(flask|flasks)\b","Flasks"),(r"\b(transmute|transmutation)\b","Transmutations"),
            (r"\b(elixir|elixirs)\b","Elixirs"),(r"\b(potion|potions|draught|draughts)\b","Potions"),
            (r"\b(oil|oils)\b","Oils"),(r"\b(antidote|antivenom|stone|stones|extract|essence)\b","Other consumables")]:
            if re.search(pattern,l): return category
        return "Other"
    if profession in ("Blacksmithing","Leatherworking","Tailoring"):
        if re.search(r"\b(bag|bags|pouch|quiver|ammo pouch|satchel)\b",l): return "Bags & containers"
        if re.search(r"\b(armor kit|armor patch|sharpening stone|weightstone|weapon chain|shield spike|spur|spurs|counterweight|shield plating)\b",l): return "Enhancements"
        if re.search(r"\b(helm|helmet|hood|hat|cap|crown|mask|headband|circlet)\b",l): return "Head"
        if re.search(r"\b(shoulder|shoulders|shoulderpads|mantle|pauldrons|spaulders|epaulets)\b",l): return "Shoulders"
        if re.search(r"\b(chestplate|breastplate|vest|robe|robes|tunic|shirt|hauberk|chestpiece|jerkin|armor)\b",l): return "Chest"
        if re.search(r"\b(bracer|bracers|wristbands|cuffs|bindings)\b",l): return "Bracers"
        if re.search(r"\b(gloves|gauntlets|mitts|handwraps|grips)\b",l): return "Gloves"
        if re.search(r"\b(belt|girdle|sash|waistband|cinch|cord)\b",l): return "Waist"
        if re.search(r"\b(leggings|pants|trousers|greaves|legguards|legplates|legwraps|kilt|breeches)\b",l): return "Legs"
        if re.search(r"\b(boots|shoes|slippers|sandals|treads|sabatons)\b",l): return "Boots"
        if re.search(r"\b(cloak|cape|drape|shroud)\b",l): return "Cloaks"
        if re.search(r"\b(shield|buckler)\b",l): return "Shields"
        if re.search(r"\b(sword|axe|mace|dagger|knife|spear|blade|hammer|maul|slicer|reaper|cleaver|rapier|dirk|cutlass|saber|sabre|polearm)\b",l): return "Weapons"
        if re.search(r"\b(bolt of|bar|bars|rod|rods|cured|thread|cloth|hide|leather scraps|buckle|skeleton key|inlaid|folded)\b",l): return "Components"
        return "Other"
    if profession == "Cooking":
        if re.search(r"\b(tea|coffee|ale|wine|brew|juice|water|eggnog|cider|beer)\b",l): return "Drinks"
        return "Food"
    if profession != "Enchanting": return "Other"
    if "wand" in l or "staff" in l and not l.startswith("enchant"): return "Wands"
    if l.startswith("runed ") and "rod" in l: return "Runed Enchanting Rods"
    if "oil" in l: return "Wizard Oils"
    if l.startswith("enchanted ") or "dust to" in l: return "Reagents"
    if l.startswith("enchant "):
        target = l.removeprefix("enchant ").split(" - ")[0]
        labels = {"2h weapon":"Two-Handed Weapon Enchants","weapon":"Weapon Enchants","bracer":"Bracer Enchants","chest":"Chest Enchants","boots":"Boots Enchants","gloves":"Glove Enchants","shield":"Shield Enchants","cloak":"Cloak Enchants","off-hand":"Off-Hand Enchants","necklace":"Necklace Enchants","ring":"Ring Enchants"}
        return labels.get(target, "Other")
    return "Other"

def manual_records(directory):
    snapshots = []
    for filename in sorted(directory.glob("*.json")):
        try:
            data = json.loads(filename.read_text(encoding="utf-8-sig"))
            if data.get("schema") != 1 or data.get("profession") != "Enchanting" or not isinstance(data.get("recipes"), list):
                raise ValueError()
            snapshots.append(data)
        except (ValueError, OSError, AttributeError):
            raise SyncError("Invalid manual character export.") from None
    if sum(key(c.get("character")) == "pepper fran" for c in snapshots) != 1:
        raise SyncError("Pepper Fran manual comparison snapshot is required.")
    return snapshots

def read_static_recipes(client, profession):
    """Read the live static skill tiers; never infer obtainable status."""
    pid = PROFESSIONS[profession]
    path = "/data/wow/profession/" + str(pid)
    meta = client.get(path, "static", "Profession reference: " + profession)
    tiers = meta.get("skill_tiers")
    if meta.get("id") != pid or not isinstance(tiers, list) or not 1 <= len(tiers) <= 20:
        raise SyncError("Invalid static profession reference: " + profession + ".")
    result = {}
    seen_tiers = set()
    for tier in tiers:
        tid = tier.get("id") if isinstance(tier, dict) else None
        if not positive(tid) or tid in seen_tiers:
            raise SyncError("Invalid static skill tier: " + profession + ".")
        seen_tiers.add(tid)
        detail = client.get(path + "/skill-tier/" + str(tid), "static", "Skill tier: " + profession)
        categories = detail.get("categories")
        if detail.get("id") != tid or not isinstance(categories, list) or not 1 <= len(categories) <= 500:
            raise SyncError("Invalid static recipe categories: " + profession + ".")
        for cat in categories:
            label = name(cat.get("name")) if isinstance(cat, dict) else ""
            rows = cat.get("recipes") if isinstance(cat, dict) else None
            if not label or not isinstance(rows, list) or len(rows) > 3000:
                raise SyncError("Invalid static recipe category: " + profession + ".")
            for row in rows:
                rid = row.get("id") if isinstance(row, dict) else None
                recipe = name(row.get("name")) if isinstance(row, dict) else ""
                if not positive(rid) or not recipe:
                    raise SyncError("Invalid static recipe: " + profession + ".")
                if rid in result and key(result[rid][0]) != key(recipe):
                    raise SyncError("Conflicting static recipe names: " + profession + ".")
                result.setdefault(rid, (recipe, label))
    if not 1 <= len(result) <= 5000:
        raise SyncError("Empty or oversized static recipe catalogue: " + profession + ".")
    return result

def find_missing_recipes(static, known, mapping):
    """Safely exclude known API IDs, known Spell IDs, internal/test recipes and ambiguous aliases."""
    known_spells = {mapping[rid] for rid in known if rid in mapping}
    known_names = {key(label) for label in known.values()}
    candidates = {}
    unmapped = set()
    excluded = set()
    for rid, (label, category) in static.items():
        if rid in known or mapping.get(rid) in known_spells:
            continue
        if re.search(r"\b(dnt|nyi|test|deprecated|unused|placeholder|obsolete)\b", label + " " + category, re.I):
            excluded.add(rid)
            continue
        if rid not in mapping:
            unmapped.add(rid)
            continue
        if key(label) in known_names:
            # Same display name with a different spell: ambiguous, not reliably missing.
            excluded.add(rid)
            continue
        candidates.setdefault(mapping[rid], []).append((rid, label, category))
    missing = {}
    for sid, rows in candidates.items():
        if len({key(row[1]) for row in rows}) != 1:
            excluded.update(row[0] for row in rows)
            continue
        rid, label, category = min(rows)
        missing[rid] = (label, category)
    return missing, len(unmapped), len(excluded)

def build_professions(client, mapping, manuals, professions=None, include_missing=False):
    professions = tuple(PROFESSIONS) if professions is None else tuple(professions)
    if "Enchanting" not in professions or len(set(professions)) != len(professions) or not all(p in PROFESSIONS for p in professions):
        raise SyncError("Invalid profession selection.")
    guild = client.get("/data/wow/guild/" + GUILD_SLUG, stage="Guild summary")
    roster = parse_roster(guild, client.get("/data/wow/guild/" + GUILD_SLUG + "/roster", stage="Guild roster"))
    manual_anchor = next(c for c in manuals if key(c.get("character")) == "pepper fran")

    def read_member(member):
        try:
            payload = client.get("/profile/wow/character/" + quote(member["slug"], safe="-") + "/professions", stage="Member professions")
        except APIStatus as err:
            if err.status in (403, 404):
                return ("unavailable", member, {}, {})
            raise
        profile = payload.get("character")
        if isinstance(profile, dict) and profile.get("slug") and key(profile["slug"]) != key(member["slug"]):
            raise SyncError("Member profession profile identity mismatch.")
        records = {}
        for profession in professions:
            try:
                records[profession] = ("ok", read_profession(payload, profession))
            except SyncError:
                records[profession] = ("incomplete", None)
        # Learn which API profession types exist without publishing roster or raw payloads.
        observed = {}
        for group in ("primaries","secondaries"):
            for p in payload.get(group,[]) if isinstance(payload.get(group),list) else []:
                pr = p.get("profession") if isinstance(p,dict) else None
                if isinstance(pr,dict) and positive(pr.get("id")):
                    n = name(pr.get("name"))
                    if re.fullmatch(r"[A-Za-z][A-Za-z -]{0,49}",n):
                        observed[(group,pr["id"])] = n
        return ("ok", member, records, observed)

    with ThreadPoolExecutor(max_workers=WORKERS) as pool:
        read_results = list(pool.map(read_member, roster))
    unavailable = sum(s == "unavailable" for s, _, _, _ in read_results)
    if unavailable == len(roster):
        raise SyncError("No accessible guild professions profiles; retaining last successful site.")
    # Verify the fixed DB2 mapping against all accessible guild enchanters, not
    # against the continued membership/profession of Pepper Fran. The original
    # export is only a Spell-ID reference; it never creates current providers.
    comparison = {}
    observed = {}
    for status, _, records, seen_types in read_results:
        observed.update(seen_types)
        if status == "ok" and records["Enchanting"][0] == "ok" and records["Enchanting"][1]:
            for rid, label in records["Enchanting"][1]["recipes"].items():
                if rid in comparison and key(comparison[rid]) != key(label):
                    raise SyncError("Inconsistent Enchanting recipe names.")
                comparison[rid] = label
    reference = unique_names((int(r["id"]),r["name"]) for r in manual_anchor["recipes"])
    if len(set(unique_names(comparison.items())) & set(reference)) < 10:
        # Without a suitable live comparison (e.g. all enchanters leave), use
        # the static recipe endpoint and the pinned mapping to verify names.
        comparison = static_mapping_reference(client,mapping,manual_anchor)
    verified = check_mapping({"recipes":comparison},manual_anchor,mapping)
    # The report contains only profession names/IDs, never member identities.
    print("Observed profession types: " + ", ".join(f"{kind}: {n} ({pid})" for (kind,pid),n in sorted(observed.items())))

    # A single profile request per member yields every configured profession. Never use
    # a manual snapshot to infer knowledge by a private/unavailable character.
    timestamp = now()
    catalogs = []
    for profession in professions:
        incomplete = sum(s == "ok" and r[profession][0] == "incomplete" for s, _, r, _ in read_results)
        crafters = [(m, r[profession][1]) for s,m,r,_ in read_results if s == "ok" and r[profession][0] == "ok" and r[profession][1]]
        if len(crafters) > 200:
            raise SyncError("More than 200 crafters; increase catalogue capacity before publication.")
        catalog = build_profession_catalogue(client,mapping,manuals,profession,crafters,
            timestamp,unavailable,incomplete,len(roster),verified,include_missing)
        catalogs.append(catalog)
    return {"schema":2, "guild":GUILD, "professions":catalogs}

def build_catalogue(client, mapping, manuals):
    # Backwards compatibility for the Enchanting-only importer.
    catalog = build_professions(client, mapping, manuals, ("Enchanting",))["professions"][0]
    return {"schema":1,"guild":GUILD,"characters":catalog["characters"],"sync":catalog["sync"]}

def build_profession_catalogue(client,mapping,manuals,profession,crafters,timestamp,unavailable,incomplete,roster_count,verified,include_missing=False):
    manual_meta = {}
    for snap in sorted(manuals, key=lambda s: s.get("exportedAt", "")):
        if snap.get("profession") != profession:
            continue
        for r in snap["recipes"]:
            if positive(r.get("id")) or (isinstance(r.get("id"), str) and r["id"].isdigit()):
                sid = int(r["id"])
                if not positive(sid):
                    continue
                prev = manual_meta.get(sid, {})
                if r.get("reagents") is None and prev.get("reagents") is not None:
                    r = {**r, "reagents":prev["reagents"]}
                manual_meta[sid] = r

    all_api_recipes = {}
    unmapped = set()
    spell_names = {}
    for _, ench in crafters:
        for rid, label in ench["recipes"].items():
            if rid not in mapping:
                unmapped.add(rid)
                continue
            if rid in all_api_recipes and key(all_api_recipes[rid]) != key(label):
                raise SyncError("Inconsistent recipe names across profiles.")
            sid = mapping[rid]
            if sid in spell_names and key(spell_names[sid]) != key(label):
                raise SyncError("Multiple distinct recipe names map to the same Spell ID.")
            spell_names[sid] = label
            all_api_recipes[rid] = label

    def metadata(entry):
        rid, label = entry
        sid = mapping[rid]
        prev = manual_meta.get(sid, {})
        try:
            detail = client.get("/data/wow/recipe/" + str(rid), "static", "Recipe detail")
        except APIStatus as err:
            if err.status != 404:
                raise
            detail = {}
        if detail and detail.get("id") != rid:
            raise SyncError("Recipe detail ID does not match request.")
        materials = material_list(detail)
        used_fallback = materials is None and isinstance(prev.get("reagents"), list)
        if used_fallback:
            materials = prev["reagents"]
        return rid, {"id": sid, "name": prev.get("name") or label,
            "category": prev.get("sourceCategory") or prev.get("category") or category_for(label, profession),
            "description": prev.get("description", ""), "difficulty":None, "favorite":False,
            "reagents":materials}, used_fallback

    with ThreadPoolExecutor(max_workers=WORKERS) as pool:
        resolved = list(pool.map(metadata, sorted(all_api_recipes.items())))
    by_recipe = {rid: record for rid, record, _ in resolved}
    fallback = sum(f for _,_,f in resolved)
    missing_materials = sum(r["reagents"] is None for r in by_recipe.values())
    snapshots = []
    for member, ench in crafters:
        by_spell = {}
        for rid in ench["recipes"]:
            record = by_recipe.get(rid)
            if record:
                sid = record["id"]
                if sid in by_spell and by_spell[sid] != record:
                    raise SyncError("Ambiguous duplicate Spell ID in one character.")
                by_spell[sid] = record
        snapshots.append({"schema":1,"character":member["character"],"region":"EU","faction":"",
            "profession":profession,"source":"Blizzard API","exportedAt":timestamp,
            "skill":ench["skill"],"maxSkill":ench["maxSkill"],"recipes":list(by_spell.values())})
    if any(c["recipes"] for _,c in crafters) and not any(c["recipes"] for c in snapshots):
        raise SyncError("No mapped recipe IDs for " + profession + ".")
    stats = {"syncedAt":timestamp, "mappingBuild":BUILD, "verifiedMappingPairs":verified,
        "rosterMembers":roster_count, "crafters":len(snapshots),
        "uniqueRecipes":len({r["id"] for c in snapshots for r in c["recipes"]}),
        "unavailableProfiles":unavailable,"incompleteProfiles":incomplete,
        "unmappedRecipeIds":len(unmapped),"unknownMaterialLists":missing_materials,
        "manualMaterialFallbacks":fallback}
    if profession == "Enchanting":
        stats["enchanters"] = len(snapshots)
    catalog = {"profession":profession,"characters":snapshots,"sync":stats}
    if include_missing:
        if unavailable + incomplete >= roster_count:
            raise SyncError("No complete profiles for missing-recipe comparison: " + profession + ".")
        static = read_static_recipes(client, profession)
        known = {rid: label for _, record in crafters for rid, label in record["recipes"].items()}
        missing, static_unmapped, excluded = find_missing_recipes(static, known, mapping)
        # Compare known recipe IDs with the static catalogue as a consistency check.
        overlap = set(static) & set(known)
        if known and not overlap:
            raise SyncError("Static catalogue has no overlap with learned recipes: " + profession + ".")
        print(f"{profession}: static catalogue {len(static)}, known overlap {len(overlap)}, missing candidates {len(missing)}; {static_unmapped} unmapped, {excluded} excluded.", flush=True)
        with ThreadPoolExecutor(max_workers=WORKERS) as pool:
            missing_resolved = list(pool.map(metadata, sorted((rid,label) for rid,(label,_) in missing.items())))
        missing_rows = []
        for rid, record, _ in missing_resolved:
            label, category = missing[rid]
            missing_rows.append({**record, "name": label, "category": category})
        catalog["missingRecipes"] = missing_rows
        stats.update({"staticRecipes":len(static), "staticKnownOverlap":len(overlap),
            "missingRecipes":len(missing_rows), "missingUnmappedRecipeIds":static_unmapped,
            "missingExcludedRecipeIds":excluded,
            "missingUnknownMaterialLists":sum(r["reagents"] is None for r in missing_rows)})
    return catalog

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", required=True, type=Path)
    parser.add_argument("--all-professions", action="store_true", help="Synchronize all configured crafting professions and Cooking.")
    args = parser.parse_args()
    client = Blizzard(os.environ.get("BLIZZARD_CLIENT_ID"),os.environ.get("BLIZZARD_CLIENT_SECRET"))
    mapping = fetch_mapping()
    manuals = manual_records(Path(__file__).resolve().parents[1] / "data" / "characters")
    candidate = build_professions(client,mapping,manuals,include_missing=True) if args.all_professions else build_catalogue(client,mapping,manuals)
    # No report includes private roster identities or raw payloads.
    args.out.parent.mkdir(parents=True,exist_ok=True)
    temp = args.out.with_suffix(".tmp")
    temp.write_text(json.dumps(candidate, ensure_ascii=False, separators=(",",":"))+"\n",encoding="utf-8")
    temp.replace(args.out)
    catalogs = candidate.get("professions", [{"profession":"Enchanting","sync":candidate.get("sync")}])
    report = "## Team nuMen professions API synchronization\n"
    for catalog in catalogs:
        report += "\n### " + catalog["profession"] + "\n\n| Check | Result |\n|---|---:|\n" + "\n".join(f"| {k} | {v} |" for k,v in catalog["sync"].items()) + "\n"
    print(report)
    if os.environ.get("GITHUB_STEP_SUMMARY"):
        with open(os.environ["GITHUB_STEP_SUMMARY"],"a",encoding="utf-8") as file:
            file.write(report)

if __name__ == "__main__":
    try:
        main()
    except SyncError as error:
        print(str(error),file=sys.stderr)
        sys.exit(1)
    except Exception:
        print("Unexpected synchronization failure; existing site will not be replaced.",file=sys.stderr)
        sys.exit(1)
