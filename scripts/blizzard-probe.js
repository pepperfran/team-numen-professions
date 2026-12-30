"use strict";

// Read-only development probe. Never commits, publishes, or logs raw API data.
// Recipe IDs returned by the Profile API are not assumed to be in the spell-ID
// namespace used by the existing addon snapshots.
const fs = require("node:fs");
const path = require("node:path");

const REGION = "eu";
const CHARACTER = "pepper-fran";
const API = "https://eu.api.blizzard.com";
const ENCHANTING_ID = 333;
const LABEL = "Pepper Fran";
const TIMEOUT = 15000;

function localizedName(value) {
  if (typeof value === "string") return value.trim();
  if (value && typeof value === "object") {
    return typeof value.en_US === "string" ? value.en_US.trim()
      : typeof value.en_GB === "string" ? value.en_GB.trim() : "";
  }
  return "";
}

function nameKey(value) {
  return localizedName(value).normalize("NFKC").replace(/\s+/g, " ").toLowerCase();
}

function validId(value) {
  return Number.isSafeInteger(value) && value > 0;
}

function readEnchanting(payload) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload))
    throw new Error("Profession response is not an object.");
  const groups = [payload.primaries, payload.secondaries];
  if (!groups.some(Array.isArray) || groups.some(g => g !== undefined && !Array.isArray(g)))
    throw new Error("Profession response has an unexpected shape.");
  const professions = groups.flatMap(g => g || []);
  const matches = professions.filter(p => p?.profession?.id === ENCHANTING_ID
    || nameKey(p?.profession?.name) === "enchanting");
  if (matches.length !== 1) throw new Error("Enchanting was not uniquely identified in the profile response.");
  const p = matches[0];
  const tiers = Array.isArray(p.tiers) && p.tiers.length ? p.tiers : [p];
  let missingLists = 0, invalidEntries = 0, invalidNames = 0;
  let skill = null, maxSkill = null;
  const byId = new Map();
  for (const tier of tiers) {
    if (!tier || typeof tier !== "object") throw new Error("Invalid profession tier.");
    if (Number.isSafeInteger(tier.skill_points) && tier.skill_points >= 0)
      skill = Math.max(skill ?? 0, tier.skill_points);
    if (Number.isSafeInteger(tier.max_skill_points) && tier.max_skill_points >= 0)
      maxSkill = Math.max(maxSkill ?? 0, tier.max_skill_points);
    if (!Array.isArray(tier.known_recipes)) { missingLists++; continue; }
    for (const recipe of tier.known_recipes) {
      if (!validId(recipe?.id)) { invalidEntries++; continue; }
      const name = localizedName(recipe.name);
      if (!name) invalidNames++;
      if (byId.has(recipe.id) && nameKey(byId.get(recipe.id).name) !== nameKey(name))
        throw new Error("Conflicting names for the same API recipe ID.");
      byId.set(recipe.id, {id: recipe.id, name});
    }
  }
  return {professionCount: professions.length, tiers: tiers.length, skill, maxSkill,
    recipes: [...byId.values()], missingLists, invalidEntries, invalidNames};
}

function indexNames(recipes) {
  const result = new Map();
  for (const recipe of recipes) {
    const key = nameKey(recipe.name);
    if (!key) continue;
    if (!result.has(key)) result.set(key, []);
    result.get(key).push(recipe);
  }
  return result;
}

function compareRecipes(apiRecipes, addonRecipes) {
  const api = indexNames(apiRecipes), addon = indexNames(addonRecipes);
  const pairs = [];
  let ambiguousNames = 0;
  for (const [key, a] of api) {
    const b = addon.get(key);
    if (!b) continue;
    if (a.length !== 1 || b.length !== 1) { ambiguousNames++; continue; }
    pairs.push({api: a[0], addon: b[0]});
  }
  return {
    pairs,
    stats: {nameMatches: pairs.length, apiOnlyNames: [...api.keys()].filter(k => !addon.has(k)).length,
      addonOnlyNames: [...addon.keys()].filter(k => !api.has(k)).length,
      ambiguousNames, equalNumericIdsAmongNamePairs: pairs.filter(p => Number(p.api.id) === Number(p.addon.id)).length}
  };
}

function signature(items, getter) {
  if (!Array.isArray(items)) return null;
  const entries = [];
  for (const row of items) {
    const id = getter(row);
    if (!validId(id) || !Number.isSafeInteger(row?.quantity) || row.quantity <= 0) return null;
    entries.push([id, row.quantity]);
  }
  return JSON.stringify(entries.sort((a,b) => a[0]-b[0] || a[1]-b[1]));
}

function compareMaterials(apiDetail, addonRecipe) {
  const a = signature(apiDetail?.reagents, row => row?.reagent?.id);
  const b = signature(addonRecipe?.reagents, row => row?.id);
  return a === null || b === null ? "unknown" : a === b ? "match" : "different";
}

async function requestJson(url, options, stage, fetcher = globalThis.fetch) {
  let response;
  try {
    response = await fetcher(url, {...options, redirect: "error", signal: AbortSignal.timeout(TIMEOUT)});
  } catch {
    // Don't report raw URLs, request headers, or network error bodies.
    throw new Error(stage + ": network failure or timeout.");
  }
  if (!response.ok) throw new Error(stage + ": HTTP " + response.status + ".");
  try { return await response.json(); }
  catch { throw new Error(stage + ": invalid JSON response."); }
}

async function tokenFor(clientId, secret, fetcher = globalThis.fetch) {
  if (!clientId || !secret) throw new Error("Missing GitHub Actions secrets BLIZZARD_CLIENT_ID and/or BLIZZARD_CLIENT_SECRET.");
  const credentials = Buffer.from(clientId + ":" + secret, "utf8").toString("base64");
  const body = await requestJson("https://oauth.battle.net/token", {
    method: "POST",
    headers: {authorization: "Basic " + credentials, "content-type": "application/x-www-form-urlencoded"},
    body: "grant_type=client_credentials"
  }, "OAuth token request", fetcher);
  if (typeof body?.access_token !== "string" || !body.access_token || /[\r\n]/.test(body.access_token))
    throw new Error("OAuth response did not contain a valid access token.");
  return body.access_token;
}

function apiGet(endpoint, namespace, token, fetcher = globalThis.fetch) {
  const url = new URL(API + endpoint);
  url.searchParams.set("namespace", namespace + "-forever-" + REGION);
  url.searchParams.set("locale", "en_US");
  return requestJson(url, {headers: {authorization: "Bearer " + token, accept: "application/json"}},
    namespace === "profile" ? "Character professions request" : "Recipe detail request", fetcher);
}

function summaryLines(stats) {
  return ["## Blizzard API read-only probe — " + LABEL,
    "", "| Check | Result |", "|---|---:|",
    ...Object.entries(stats).map(([label, value]) => "| " + label + " | " + value + " |"),
    "", "Name matches are diagnostic only. Numeric API recipe IDs must be mapped to crafting Spell IDs before publication.",
    "This test does not write any files into the published catalogue."].join("\n");
}

async function probe({clientId, secret, addon, fetcher = globalThis.fetch}) {
  if (addon?.character !== LABEL || addon.profession !== "Enchanting" || !Array.isArray(addon.recipes) || !addon.recipes.length)
    throw new Error("Existing Pepper Fran export is missing or invalid.");
  const token = await tokenFor(clientId, secret, fetcher);
  const response = await apiGet("/profile/wow/character/" + CHARACTER + "/professions", "profile", token, fetcher);
  const enchant = readEnchanting(response);
  const comparison = compareRecipes(enchant.recipes, addon.recipes);
  let sampleCount = 0, matchedMaterials = 0, differentMaterials = 0, unknownMaterials = 0, detailErrors = 0;
  // Three provisional name-matched samples only: never download the whole guild in this test.
  for (const pair of comparison.pairs.filter(p => Array.isArray(p.addon.reagents) && p.addon.reagents.length).slice(0,3)) {
    sampleCount++;
    try {
      const detail = await apiGet("/data/wow/recipe/" + pair.api.id, "static", token, fetcher);
      const result = compareMaterials(detail, pair.addon);
      if (result === "match") matchedMaterials++;
      else if (result === "different") differentMaterials++;
      else unknownMaterials++;
    } catch { detailErrors++; }
  }
  const stats = {
    "Professions reported": enchant.professionCount,
    "Enchanting tiers": enchant.tiers,
    "Enchanting skill": enchant.skill ?? "Unknown",
    "Enchanting maximum skill": enchant.maxSkill ?? "Unknown",
    "Known Enchanting API recipe IDs": enchant.recipes.length,
    "Addon export recipes": addon.recipes.length,
    "Unambiguous name matches": comparison.stats.nameMatches,
    "Names only in API": comparison.stats.apiOnlyNames,
    "Names only in addon": comparison.stats.addonOnlyNames,
    "Ambiguous name matches": comparison.stats.ambiguousNames,
    "Name matches with equal numeric IDs": comparison.stats.equalNumericIdsAmongNamePairs,
    "Tiers with missing recipe arrays": enchant.missingLists,
    "Invalid recipe IDs": enchant.invalidEntries,
    "Missing recipe names": enchant.invalidNames,
    "Recipe-detail samples": sampleCount,
    "Sample material lists matching addon": matchedMaterials,
    "Sample material lists differing": differentMaterials,
    "Sample material lists unknown": unknownMaterials,
    "Sample detail request failures": detailErrors
  };
  return {stats, complete: enchant.recipes.length > 0 && comparison.stats.nameMatches > 0 &&
    !enchant.missingLists && !enchant.invalidEntries && !enchant.invalidNames};
}

if (require.main === module) {
  (async () => {
    const addon = JSON.parse(fs.readFileSync(path.resolve(__dirname, "../data/characters/pepper-fran.json"), "utf8"));
    const result = await probe({clientId: process.env.BLIZZARD_CLIENT_ID, secret: process.env.BLIZZARD_CLIENT_SECRET, addon});
    const report = summaryLines(result.stats);
    console.log(report);
    if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, report + "\n");
    if (!result.complete) throw new Error("The API recipe response is incomplete or could not be matched. Catalogue unchanged.");
  })().catch(error => {
    // Only controlled errors or a generic failure; no stack, response body, environment or token.
    const msg = typeof error?.message === "string" && /^(Missing GitHub|Existing Pepper|OAuth|Character professions|Profession response|Enchanting was|Invalid profession|Conflicting names|The API recipe)/.test(error.message)
      ? error.message : "The Blizzard API probe failed. Catalogue unchanged.";
    console.error(msg);
    process.exitCode = 1;
  });
}
module.exports = {readEnchanting,compareRecipes,compareMaterials,probe,tokenFor};
