# Blizzard API integration

The production workflow synchronizes the seven crafting professions
(including Cooking) from the current EU Forever Team nuMen guild roster.
See the repository README for scope and publication behavior.

## One-time setup

1. Register a client at https://develop.battle.net/access/clients. Use the
   Team nuMen site as the service URL and describe the read-only profession
   catalogue. The client-credentials flow does not use a redirect callback.
2. In Settings → Secrets and variables → Actions, create the repository
   secrets `BLIZZARD_CLIENT_ID` and `BLIZZARD_CLIENT_SECRET`.
   Never paste actual credentials into an issue, commit, Discord message, or chat.
3. In Actions, run **Preview automatic guild professions (read-only)** to
   test the complete synchronization without publishing, or run the Pages
   workflow to publish a validated catalogue.

## Data handling

The profile namespace is `profile-forever-eu`; recipe details use the
Forever static namespace. A client-credentials grant obtains an application
token. The synchronizer validates the recipe ID to Spell ID bridge against
reference recipes and omits unavailable profiles and unmapped recipe IDs.
No raw responses or credentials are published. The historical single-character
API probe is retained for diagnostics; the production workflow does not use it
and does not require the test character to remain in the guild.

Useful references:
- https://us.forums.blizzard.com/en/blizzard/t/wow-forever-api-what-works-so-far-plus-a-ts-client/60334
- https://github.com/cageymage/fuzion/issues/101
- https://github.com/Awepeeps/wow-forever-guild-report
