# Local undo after remote hydration

GB-T3.R1 ([#98](https://github.com/CompleteTech-DiscordApps/guildboard/issues/98)), bounded research follow-up, 2026-12-26 UTC. This is a separate entry point for the locked Excalidraw 0.18.1 / React 18.3.1 fixture, not an implementation of authorized undo. ADR 0001 and the accepted system contract require server authority; revision-aware accepted-intent undo and canonical payloads remain for the canvas ADR work. The earlier [hydration observer](../../research-fixtures/canvas/hydration-observer.js) compares projections and its offline test demonstrates that a delayed old callback is indistinguishable from a local edit. These observations cannot establish origin or authorization.

## Experiment

From `research-fixtures/canvas`, run on a host with a working Chromium sandbox:

```sh
npm ci --ignore-scripts
npm test
npm run build
node remote-undo-probe.mjs > remote-undo-observations.json
```

The last command uses the checked-in fixture bundle, loopback server and network guard, blocks service workers and remote browser environment configuration, and starts a fresh page for each case. It seeds a live rectangle and a tombstone with `NEVER`, clears history, then draws a rectangle through pointer input. The editor is focused and focus is verified before the rectangle shortcut. The local-only control presses Control+Z (Meta+Z on macOS) without another update. Two other pages receive a synthetic `NEVER` hydration moving either the original separate rectangle or the drawn rectangle by 70 units and increasing its version and changing its version nonce, followed by the same undo shortcut. The JSON records the resolved shortcut. It records the ordered full scene including deleted elements before local input, before hydration, before undo and after undo, and full callback scenes labeled by collection phase. Phase labels record when the callback arrived, not the callback's origin. Callback overflow, missing checkpoints or failed prerequisites invalidate evidence. Drawing must preserve the ordered seed and appear in a local-phase callback; hydration must change only the intended position, version and nonce and appear in a remote-phase callback. When undo changes the scene, the probe waits up to five seconds for an undo-phase callback that matches the full ordered snapshot. If the wait expires, the probe prints the observations and fails validation. A remote undo that leaves the scene unchanged can pass without an undo-phase callback. The control must restore the seed, allowing only the drawn rectangle’s tombstone. The two remote outcomes, including changes to the seeded tombstone, are retained as findings rather than forced to match a preferred result. The JSON is synthetic fixture data; do not put real board content in it.

The focused offline test uses fabricated observations to exercise completeness, tombstones, the remote setup, overflow, the positive control and acceptance of a divergent result. It does not test browser history. The collector is not part of the existing default browser smoke or CI workflow. A successful run must retain and inspect its full JSON, browser version, exact revision and environment; it is not a canonical payload or server operation.

## Execution and limits

At base `b771ad89af2d4c0a20dd4a69b1642e4fc1509d1d` plus this change, Ubuntu 24.04.5, Node 24.24.0 and Playwright 1.56.1: locked installs, 118 fixture unit tests and fixture bundle passed. The initial standalone browser run exited 1 because managed Chromium was absent. Installing managed Chromium 141.0.7390.37 succeeded, but the next run exited 1 for missing host libraries. An unprivileged temporary library extraction allowed another attempt to reach Chromium, which exited before opening a page because no usable sandbox was available. The sandbox was not disabled. **There are no local browser observations or undo findings for these cases yet.** An owner of a supported sandboxed runner must execute the command and preserve the results; current-head hosted CI and fresh independent canvas review are also pending.

No Discord Activity, real devices or assistive technology were tested. This synthetic single-browser ordering is not concurrent server delivery, reconnect, permission revocation, durable history or production acceptance. Native undo may not satisfy the accepted contract even if a particular observed scene looks desirable. Full #98 acceptance and downstream canvas contract and verification work remain open.
