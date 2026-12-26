# Activity scaffold

The client is a static React shell. It reports that it is not connected and does
not load a board, authenticate users, or grant permissions. The reconnect module
remains a separate client-side seam. SDK, canvas and server integration are future
work.

From the repository root, install with `npm ci --ignore-scripts` on Node 24 and
run `npm run build`. The static bundle is written to `engineering-build/activity`;
the TypeScript workspace output remains in `apps/activity/dist`. Run
`node --test tests/engineering/activity-scaffold.test.mjs` for the shell smoke
test. Local output does not establish Discord, VPS, device or accessibility
acceptance.
