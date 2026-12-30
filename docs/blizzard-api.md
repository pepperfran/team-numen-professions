# Blizzard API proof of concept

This first stage is **read-only**. The production site still builds from the
existing JSON files. No API results are written to the public catalogue, no
guild-wide data is requested, and no credentials are printed or published.

## One-time setup

1. Register a client at https://develop.battle.net/access/clients. Use the
   Team nuMen site as the service URL and describe the read-only profession
   catalogue. The client-credentials flow does not use a redirect callback.
2. In this repository's Settings → Secrets and variables → Actions, create
   two repository secrets: `BLIZZARD_CLIENT_ID` and `BLIZZARD_CLIENT_SECRET`.
   Never paste actual credentials into an issue, commit, Discord message, or chat.
3. In Actions, select **Test Blizzard API (read-only)**, select main, and
   click Run workflow. The job summary compares the public EU Pepper Fran
   profession profile with the current addon export.

## Scope and next steps

The community-reported EU profile endpoint is:
`/profile/wow/character/pepper-fran/professions?namespace=profile-forever-eu&locale=en_US`.
A client-credentials grant obtains an application token. The probe checks only
the existing enchanter and up to three provisionally name-matched recipe details.
It does not assume database recipe IDs equal in-game crafting Spell IDs.

A positive test is evidence that the endpoint responds; it is NOT sufficient
proof for automatic publication. Before enabling automatic sync, verify the
recipe-ID-to-Spell-ID bridge, deal with incomplete API responses (including
unavailable/opted-out profiles), retain last verified data with its original
timestamp, scope the roster appropriately, and avoid publishing unwanted data.

Useful references:
- https://us.forums.blizzard.com/en/blizzard/t/wow-forever-api-what-works-so-far-plus-a-ts-client/60334
- https://github.com/cageymage/fuzion/issues/101
- https://github.com/Awepeeps/wow-forever-guild-report
