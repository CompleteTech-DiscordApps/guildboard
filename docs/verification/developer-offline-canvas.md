# Follow a canvas change offline

With a checkout and Node 24, you can trace a synthetic rectangle from ID
conversion to a recorded callback. These four [canvas fixture](../../research-fixtures/canvas)
tests use Node built-ins and local source files. You can run them without
`node_modules`, an installed editor, a browser, credentials or network access.

Start at the **repository root**. Check that `node --version` prints `v24.x.x`
and note `git rev-parse HEAD` with your results. Run each marked example in
order. Expect exit code zero and no failed or skipped tests in each run.
The [full setup sequence](../development.md#local-foundation-setup) still
applies to the repository build and broader suites.

## 1. Keep the rectangle's ID

<!-- offline-canvas -->
```sh
node --test research-fixtures/canvas/preserve-ids.test.mjs
```

The test passes a stand-in converter to [`preserveElementIds`](../../research-fixtures/canvas/preserve-ids.mjs).
It checks that the helper passes the original array once with
`{ regenerateIds: false }` and returns the converter's result unchanged.
This checks the request to preserve `remote-baseline`. Actual conversion
with the pinned editor needs a browser probe.

## 2. Compare a callback with the accepted scene

<!-- offline-canvas -->
```sh
node --test research-fixtures/canvas/hydration-observer.test.mjs
```

Hydration loads an accepted scene into the editor. The synthetic
[observer](../../research-fixtures/canvas/hydration-observer.js) compares an
ordered projection of each element's `id`, `type`, `x`, `y`, `width`, `height`
and `isDeleted`. It includes tombstones (deleted elements). Removing or
reviving a tombstone changes the projection. Changing only `version` leaves
it unchanged.

`accept` updates the accepted projection. Each `observe` compares the callback
with both the accepted and last observed projections, then remembers the
callback. A match with either returns `false`. An immediate duplicate
callback therefore produces no further candidate, even for a new array.
A projection different from both returns `true`.

## 3. Check what a candidate can mean

<!-- offline-canvas -->
```sh
node --test research-fixtures/canvas/hydration-sequences.test.mjs
```

In the first [trace](../../research-fixtures/canvas/hydration-sequences.test.mjs),
two accepted replacements, a local edit and its duplicate give
`false, false, true, false`. The test supplies the cause labels. Compare
the other traces to see why a candidate remains **unverified**.

- A delayed echo of an older scene can look identical to a local move back
  to that position. Reordering elements can also produce a false positive.
- A real edit can be missed if it matches the last observation after a
  newer scene was accepted but before its callback arrived.

A callback alone cannot prove local intent, permission or a saved change.
[ADR 0201](../adr/0201-canvas-schema-adapter-undo.md) separates local
gestures from hydration and rollback. Server authorization and a matching
durable receipt remain separate requirements.

## 4. Inspect what the recorder keeps

<!-- offline-canvas -->
```sh
node --test research-fixtures/canvas/record-change.test.mjs
```

[`recordSceneChange`](../../research-fixtures/canvas/record-change.mjs)
snapshots the projected fields plus `version`, along with view mode and
file keys. It omits element text and file contents. Changing the original
element later leaves the snapshot intact. Recording stops at 200 events,
so the end of the log cannot establish that callbacks stopped.

## Diagnose an incomplete run

| Observation | Next step |
| --- | --- |
| Node is missing or has another major version | Select Node 24 on PATH and recheck the version before running the examples. |
| `Could not find` names a test file | Check the working directory and confirm the named suite exists at the recorded revision. The suite did not run. |
| `ERR_MODULE_NOT_FOUND` names an import such as `hydration-observer.js` | The suite started loading but a dependency was missing. Check the local source files at the same revision. These four examples require no npm install. |
| An assertion fails or a run is interrupted | Keep the suite name and failure or interruption with the revision. Rerun that exact example and require a complete result before reporting success. |

## What still needs separate evidence

For **GB-T13.01** and **GB-T3.R1**, a pass here establishes only local
synthetic behavior. The [canvas research record](../research/canvas-feasibility.md)
and [browser workflow](../../.github/workflows/canvas-feasibility.yml)
describe the separate locked fixture install and managed, sandboxed Chromium
checks. With those prerequisites, run `npm run probe` in
`research-fixtures/canvas` for the pinned Excalidraw editor, hydration,
rollback, undo and writable/viewer input. Run `npm run probe:network`
separately for request controls.

Real Discord Activity launch, iframe focus and proxy behavior need dated
desktop, web and mobile trials. Check touch and stylus on physical devices
and keyboard navigation and announcements with assistive technology.
Server-side permissions, concurrent edits, durable recovery and GoDaddy
Linux VPS deployment each need their own verification.
