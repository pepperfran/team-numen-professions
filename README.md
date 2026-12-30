# Team nuMen Professions

A public, read-only guild enchanting directory for WoW Forever. It reuses the
existing Forever Enchant Export addon and the original compact fantasy-themed
catalogue, with a merged recipe list, character filter, crafter names, skill,
material quantities, Wowhead links/icons and last export timestamps.

## Updating the guild directory

1. Ask each member to install the [Forever Enchant Export addon](https://pepperfran.github.io/team-numen-professions/downloads/ForeverEnchantExport.zip), open their own Enchanting profession and enter `/enchant-export`.
2. They copy the **JSON only** and send it to the repository owner via Discord.
3. The owner creates a file in [`data/characters/`](https://github.com/pepperfran/team-numen-professions/tree/main/data/characters), e.g. `pepper-fran.json`. To update it, edit/replace the **same file** so that the directory contains one snapshot per character.
4. Commit to `main`. GitHub Actions validates all files, builds a static catalogue
   and deploys to [GitHub Pages](https://pepperfran.github.io/team-numen-professions/).

Members don't require GitHub accounts or repository write access. Nothing can
be submitted or changed through the public website. Duplicate character names
(within a region), malformed data, duplicate recipe IDs and unreasonable values
fail validation before deployment; fix the offending file and commit again.
The website's data reflects the latest submitted exports, not a live game sync.
All snapshots committed to the public repository are publicly readable; obtain
consent and **do not commit anything other than the intended recipe export**.

## One-time setup

Create the public repository on the intended account. In GitHub **Settings →
Pages**, select **GitHub Actions** as the source, then run the
**Build and publish Team nuMen professions** workflow from the Actions tab.
Use GitHub's private `noreply` identity for commits.

## Local development

Requires Node.js (20+) and Python 3 (standard library only). No npm packages or
API keys are required.

```bash
node --test tests/*.test.js
node scripts/build.js
python3 -m http.server 8000 --directory dist
```

Open http://localhost:8000. Only the files explicitly copied to `dist/` are
deployed. The merged catalogue is generated from every JSON file under
`data/characters/`; there is no manifest to maintain.

## Data handling

Recipe IDs are deduplicated across characters. In all-enchanters mode, the
latest export with a known reagent list is the material reference. A character
filter shows their own export, and if material quantities differ across
exports, the detail view identifies the snapshot being used instead of silently
mixing them. Only known learned recipes from supplied snapshots are listed.
Favorites are stored locally in the visitor's browser; no login or secret is
used. Wowhead's external tooltip service and CDN provide original icons and
tooltips, with symbolic fallback icons if unavailable.

This is an unofficial fan-made project. WoW Forever and related content belong
to their respective owners; the project is not affiliated with Blizzard or
Wowhead.

Source code is licensed under the GNU GPL v3, matching the original project. See LICENSE.
