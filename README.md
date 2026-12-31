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
mean that zero known providers is not proof of zero actual providers. There
is no voting, request persistence or submission endpoint in this version.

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
python3 -m unittest discover -s tests -p test_sync_enchanting.py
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
