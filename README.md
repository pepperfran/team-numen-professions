# Team nuMen Professions

A public, read-only guild profession directory for WoW Forever. Enchanting,
Engineering, Alchemy, Blacksmithing, Leatherworking, Tailoring and Cooking
each have a separate tab with recipes, crafter names, skill, materials,
Wowhead links/icons and last update timestamps. Gathering professions,
Fishing and First Aid are excluded.

## Shareable profession links

Each tab updates the URL fragment (for example
[Alchemy](https://pepperfran.github.io/team-numen-professions/#alchemy)
or [Cooking](https://pepperfran.github.io/team-numen-professions/#cooking)).
Opening or refreshing a profession link selects that tab automatically;
browser back and forward navigation also works. A URL without a recognized,
available profession defaults to Enchanting.

## Missing recipes

The **Missing** filter in each profession switches from the known recipes to
recipes listed by Blizzard's static profession/skill-tier API but not learned
by any accessible guild profile. The character filter is disabled in this
guild-wide view. Missing recipes have zero known providers and show the
available reagent details. Recipe and material search, Wowhead links and
local favorites still work. The next successful sync removes entries that
have been learned by a guild crafter.

Unmapped IDs, obvious internal/test recipes and ambiguous spell/name aliases
are omitted rather than guessed. The static source is not proof that every
listed recipe is currently obtainable; unavailable character profiles also
mean that zero known providers is not proof of zero actual providers.

### Availability cleanup and manual corrections

The build conservatively classifies missing recipes by **Spell ID** using the
Forever profession files from [AllTheThings](https://github.com/ATTWoWAddon/AllTheThings)
(MIT-curated source mappings) and the Forever player-observation source data
from [QuestieDB](https://github.com/Questie/QuestieDB) (GPL-3.0). Both repositories
are read at resolved commit revisions; source Lua is parsed as text, never
executed. Questie trace-based acquisition sources are matched using the pinned
client teaching-item mapping. Historical Classic data and old ATT Missing DB
lists are not evidence of present-day unavailability.

Only explicitly unreleased records without positive source evidence are hidden
by default. Unknown availability stays visible. Active source mappings and
documented acquisition observations take precedence over an automatic
unreleased classification; neither proves continued in-game obtainability.
**Show hidden** reveals the excluded recipes without allowing new votes for them.
Existing votes are retained in D1 and become visible if the recipe is eligible
again. Learned recipes and guild crafter data are not changed by cleanup.

Edit [data/recipe-overrides.json](data/recipe-overrides.json) in the repository to
correct a result. Use the **Spell ID** from the report, not a Blizzard recipe ID
or the recipe-item ID. In the corresponding profession object add an entry,
for example (example only — not an active override):

```json
"Enchanting": {
  "25130": { "action": "show", "reason": "Verified in game after the update" }
}
```

`show` forces a missing recipe to remain visible; `hide` explicitly excludes it.
Both override automatic decisions for missing recipes only. Delete an entry to
restore automatic classification. A learned recipe always remains in the known
catalogue, even if an override exists. Invalid overrides or unavailable/invalid
sources stop publication rather than silently changing the filter.

### Cleanup log

Open **Actions → Build and publish Team nuMen professions → latest run**. Each
successful classification writes the number of hidden/visible/unverified
recipes and the exact excluded Spell IDs, names and reasons per profession to
the job summary. The **recipe-cleanup-report** artifact contains the Markdown
summary and complete machine-readable JSON (including positive evidence,
source revisions, and unused overrides). The preview workflow has an equivalent
read-only report. Artifacts request 90-day retention, subject to repository
settings. There are no automated Git commits, repository write permissions or
private roster/credential data in these reports.

## Automatic profession synchronization

GitHub Actions retrieves the EU Forever guild roster, reads available
members' profession profiles once and enriches their known recipes via
the Blizzard API. It publishes only validated profession catalogues to
GitHub Pages, not the roster, raw responses, access tokens or account data.

The workflow runs on pushes to main and every six hours (17 minutes past the
hour, UTC). To refresh sooner, run **Build and publish Team nuMen professions**
in Actions. The catalogue is rebuilt from the current roster and profession
profiles, so characters who leave the guild or unlearn a profession disappear
after the next successful synchronization. Unavailable or incomplete profiles
are omitted; the footer indicates coverage limitations and the time of the
successful retrieval. Blizzard may itself update character profiles with a delay.
An unexpected synchronization or build failure leaves the last successful site
online. Non-Enchanting navigation categories are inferred from English recipe
names, not represented as authoritative in-game categories.

Blizzard's recipe IDs are not Spell IDs. The synchronizer uses the pinned
WoW Forever SkillLineAbility DB2 mapping (build 1.60.1.71619, via wago.tools),
verified against reference recipes on every run. Unmapped recipe IDs are counted
and omitted rather than guessed. If a client patch changes the mapping, update
the build in scripts/sync-enchanting.py and verify it using the read-only
**Preview automatic guild professions** workflow before publishing.
The existing JSON snapshots in data/characters/ are retained solely for
mapping validation and missing reagent metadata for verified Spell IDs; they
are not used to determine current providers. The retired export addon and its
manual publication workflow are no longer part of the site.

Members don't need GitHub accounts or repository write access. Nothing can be
submitted or changed through the public website. Favorites are local to the
visitor's browser and scoped to the selected profession.

## Setup

In Settings → Pages, select GitHub Actions. In **Settings → Secrets and variables
→ Actions**, create repository secrets `BLIZZARD_CLIENT_ID` and
`BLIZZARD_CLIENT_SECRET`. Use a Blizzard OAuth client. Never put credentials
in a file, browser script or public log. Use GitHub's private noreply identity
for commits. The workflow has no repository write permission.

## Local development

Requires Node.js (20+) and Python 3 (standard library only). No npm packages or
API credentials are needed to run tests or build a local Enchanting fixture.

```bash
node --test tests/*.test.js
python3 -m unittest discover -s tests -p 'test_*.py'
node scripts/build.js
# In GitHub Actions: scripts/sync-enchanting.py --all-professions --out candidate.json
python3 -m http.server 8000 --directory dist
```

Open http://localhost:8000. Only explicitly generated/copied static files in
dist/ are deployed. Wowhead's external tooltip service and CDN provide icons
and tooltips, with symbolic fallback icons if unavailable.

This is an unofficial fan-made project. WoW Forever and related content belong
to their respective owners; the project is not affiliated with Blizzard or
Wowhead.

Source code is licensed under the GNU GPL v3, matching the original project.
See LICENSE.


## Anonymous recipe requests (Voting)

In the Missing filter, the small arrow toggles a request for a currently missing recipe. Counts are shared across visitors; Most wanted shows only requested recipes, in descending order. A random browser ID is created and saved in localStorage only on the first vote. The API stores only a SHA-256 hash of that ID and the profession/recipe ID. No login, email, character name, IP address or browser fingerprint is stored in the votes database. Browser data deletion or a different device gives a different identity; this is a low-stakes demand signal, not a verified guild poll.

Cloudflare Worker `team-numen-votes` uses D1 database `team-numen-votes` (EU jurisdiction). `worker/schema.sql` initializes its schema; `wrangler.toml` configures the D1 and three separate rate limit bindings (20 write attempts per browser/minute, 100 per network/minute, 120 reads including health checks per network/minute). Cloudflare's counters are approximate and local to its edge locations; they reduce database abuse but do not guarantee protection from distributed traffic or Worker request quotas. Public aggregate counts are edge-cached for up to 30 seconds; a successful vote invalidates the local cache. Personal membership and counts for your own voted recipes are always read directly from D1 with a voter index. No personalized response is cached, and public API responses use no-store. The database primary key prevents duplicates even across locations. PUT is idempotent and explicit (add or withdraw). Only valid, non-hidden missing recipes from the Pages build's ID-only catalogue are eligible. The Worker caches that list for up to 60 seconds; learned recipes and their votes are omitted from the active list, but historical votes remain stored and may reappear if they become missing again. The API accepts site-origin writes; origin headers are not identity credentials, so visitors outside the guild can also vote. No votes or browser IDs are written to GitHub. If the voting service is unavailable, the recipe catalogue still works.

### Deploy / maintain

Cloudflare Workers Builds: connect only `pepperfran/team-numen-professions`, use the repository root, production branch `main`, and deploy command `npx wrangler deploy`. The Worker name, D1 database binding and limits are in `wrangler.toml`. No new GitHub API token is needed. Only the standard read-only GitHub Actions token is used for checkout; availability sources are fetched publicly without secrets. The Pages workflow publishes `data/missing-vote-ids.json` alongside the catalogue every six hours. Ensure the D1 schema has been applied once (D1 console or `wrangler d1 execute team-numen-votes --remote --file worker/schema.sql`). `/health` checks the DB with a bounded query and validates the rate limit bindings. For an existing database, reapply the idempotent schema to add the voter index without changing votes. No API credentials, database rows, or worker logs are published in GitHub Pages.

Run `node --test tests/*.test.js` with Node.js 24 and `python3 -m unittest discover -s tests -p 'test_*.py'` before deploying.
