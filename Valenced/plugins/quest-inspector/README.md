# Quest Inspector

A Valenced plugin that lists every quest Discord has for you (hidden ones too), shows where each one is available,
accepts them, and claims the reward when they finish. See the settings screen for the next step it recommends.

## Layout

Edit the files in `src/`, never `index.js` itself. Valenced loads one script, so `node build.js` joins `src/*.js`
(in file-name order) into `index.js` and fills in the version from `manifest.json`. Commit both, because the repo's
CI only zips what is committed. `src/` sections: header and settings defaults (VPN links are at the top), helpers,
quest details (tracker), country, live checks, regions, reading a quest, loading the list (and the saved copy that
fills the screen at start), recording and accepting, claiming and auto-accept, health check and report, Discord's own
Quests screen, the settings screen, then `start()`.

## Push updates

The plugin subscribes to Discord's own gateway events (`QUESTS_USER_STATUS_UPDATE`, `QUESTS_USER_COMPLETION_UPDATE`)
through `V.discord.flux.onFluxEventDispatched` and patches progress, completion and claims into its cache the
moment Discord sends them, instead of waiting for the next poll. This is additive: a brand new quest still needs a
real `GET /quests/@me`, so the usual polling keeps running underneath as the only way to notice one appearing. If
the hook isn't available (wrong Valenced version, API renamed), it's skipped silently and polling alone still
works; the health check's "Push updates" row says whether it's hooked and how many updates it has seen.

## Bug reports

Run `node obfuscateWebhook.js '<your Discord webhook URL>'` and paste the `WEBHOOK_PARTS` line it prints into
`src/00-header.js`. This only keeps the URL from sitting in the file as plain text; it does not hide it from
someone who runs the plugin and logs what it sends, so still use a private channel and delete the webhook if it
is ever abused. While `WEBHOOK_PARTS` is empty, reporting is off.

"Copy report" always copies the text, and sends it too (as `report-<number>.txt`, with the reporter's Discord name
and id, never the token) unless the "Send reports to the developer" switch in Details and tools is turned off.

## Install count

No server of ours is involved: it uses a free, keyless counter (countapi.mileshilliard.com's drop-in replacement
for the old countapi.xyz). The first time a user opens the plugin it adds 1 under one shared key for every
install; nothing about the account is sent. The "People who installed this plugin" row reads the same total
without adding to it. A switch in Details and tools turns this off per user.

## Test

- `node build.js` rebuilds `index.js`; `node build.js --check` fails if it is out of date.
- `node test/unit.js` unit-tests the pure logic (regions, access, backoff, language, grouping, saved list, redaction).
- `node test/check.js` runs everything: the unit tests, the sync check, and the plugin against a mock Discord
  (no network, no phone): loading without the Quests screen, accepting, claiming once, auto-accept off by default
  and working when on, health rows, and no errors.

Bump `version` in `manifest.json` whenever the plugin changes (x.x.number; the middle number for bigger features),
or the repo build refuses to publish it. Then run `node build.js`, `python3 ../../build.py`, commit and push.
