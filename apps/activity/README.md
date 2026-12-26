# Activity scaffold

The client is a static React shell. It reports that it is not connected and does
not load a board, authenticate users, or grant permissions. The reconnect module
remains a separate client-side seam. SDK, canvas and server integration are future
work.

From the repository root, install with `npm ci --ignore-scripts` on Node 24 and
run `npm run build` or `npm run build --workspace @guildboard/activity`.
Both commands check workspace boundaries and types before bundling the Activity.
The completed `engineering-build/manifest.json` covers the static files in
`engineering-build/activity` and workspace outputs including `apps/activity/dist`. Run
`node --test tests/engineering/activity-scaffold.test.mjs` for the shell smoke
test. Local output does not establish Discord, VPS, device or accessibility
acceptance.
