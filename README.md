# Team nuMen Professions

A public, read-only guild profession directory for WoW Forever. Enchanting and
Engineering are available as separate tabs, each with a merged recipe list,
character filter, crafter names, skill, materials, Wowhead links/icons and last
update timestamps.

## Automatic profession synchronization

GitHub Actions retrieves the EU Forever guild roster, reads the available
members' profession profiles once and enriches their known Enchanting and
Engineering recipes via the Blizzard API. It publishes only the validated
profession catalogues to
GitHub Pages, not the roster, raw responses, access tokens or account data.

The workflow runs on pushes to main and every six hours (17 minutes past the
hour, UTC). To refresh sooner, run **Build and publish Team nuMen professions**
in Actions with mode `api`. Unavailable or incomplete profiles are omitted;
the footer indicates coverage limitations and the time of the successful
retrieval. Blizzard may itself update character profiles with a delay.
An unexpected synchronization or build failure leaves the last successful
site online. Only Enchanting and Engineering are imported at this stage. The
Engineering navigation categories are inferred from English recipe names, not
represented as authoritative in-game categories.

Blizzard's recipe IDs are not Spell IDs. The synchronizer uses the pinned
WoW Forever SkillLineAbility DB2 mapping (build 1.60.1.71619, via wago.tools),
verified against the known Pepper Fran export on every run. Unmapped recipe
IDs are counted and omitted rather than guessed. If a client patch changes
the mapping, update the build in scripts/sync-enchanting.py and verify it using
the read-only **Preview automatic guild professions** workflow before publishing.
The API supplies reagents where available; existing manually exported
metadata may fill an absent reagent list for the same verified Spell ID.

## Guild recommendations

The green diamond (◆) identifies a centrally curated guild recommendation.
Use the **Guild** filter to see only recommendations in the selected profession.
The gold star is still a personal favorite stored only in the visitor's
browser. Both filters can be combined.

To change the global list, open
[**data/guild-recommendations.json**](https://github.com/pepperfran/team-numen-professions/blob/main/data/guild-recommendations.json)
in GitHub, click the edit pencil and add or remove a recipe under its profession.
Each entry has a numeric Spell ID (the number in its Wowhead spell link) and a
readable name, for example:

```json
{"id": 12760, "name": "Goblin Sapper Charge"}
```

Commit to main; the normal Pages workflow validates and publishes the change.
Only repository writers can change the central list; visitors cannot edit it.
The Spell ID is authoritative. A recommendation is displayed only if the
current catalogue has at least one provider of that recipe; the retained
configuration becomes visible again when a guild member relearns it.
The initial selection is a suggested set of endgame enchants and raid
consumables/utility items, not an exhaustive BiS ranking.

## Manual fallback

The existing [Forever Enchant Export addon](https://pepperfran.github.io/team-numen-professions/downloads/ForeverEnchantExport.zip)
remains available as a fallback. Open Enchanting and enter
`/enchant-export`, then send only the JSON to the repository owner.
The owner can update the corresponding file in `data/characters/`.
These snapshots are not automatically merged as evidence of who knows a
recipe. To publish the manual snapshots instead, run the Pages workflow with
mode `manual` explicitly. The manual fallback only contains Enchanting; the Engineering tab is disabled
until the next successful API run replaces that manual catalogue.

Members don't need GitHub accounts or repository write access. Nothing can be
submitted or changed through the public website. All committed manual
snapshots are public; obtain consent and never commit private information.

## Setup

In Settings → Pages, select GitHub Actions. In **Settings → Secrets and variables
→ Actions**, create repository secrets `BLIZZARD_CLIENT_ID` and
`BLIZZARD_CLIENT_SECRET`. Use a Blizzard OAuth client. Never put credentials
in a file, browser script or public log. Use GitHub's private noreply identity
for commits. The workflow has no repository write permission.

## Local development

Requires Node.js (20+) and Python 3 (standard library only). No npm packages or
API credentials are needed to test and build the manual catalogue.

```bash
node --test tests/*.test.js
python3 -m unittest discover -s tests -p test_sync_enchanting.py
node scripts/build.js
# In GitHub Actions: scripts/sync-enchanting.py --all-professions --out candidate.json
python3 -m http.server 8000 --directory dist
```

Open http://localhost:8000. Only explicitly generated/copied static files in
dist/ are deployed. Favorites are local to the visitor's browser. Wowhead's
external tooltip service and CDN provide icons and tooltips, with symbolic
fallback icons if unavailable.

This is an unofficial fan-made project. WoW Forever and related content belong
to their respective owners; the project is not affiliated with Blizzard or
Wowhead.

Source code is licensed under the GNU GPL v3, matching the original project. See LICENSE.
