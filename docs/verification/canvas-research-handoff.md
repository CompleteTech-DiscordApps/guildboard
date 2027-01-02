# Canvas research handoff (GB-T3.R1 / GB-T3.D1)

This guide reproduces individual investigations in the isolated
`research-fixtures/canvas` package. It is a contributor map to the historical
evidence in [`canvas-feasibility.md`](../research/canvas-feasibility.md), not
editor adoption or T3 acceptance. Start at the repository root unless a command
below names the fixture directory.

## Setup and test boundaries

The fixture is not a root workspace. Its lockfile pins Excalidraw 0.18.1,
React/ReactDOM 18.3.1, esbuild 0.25.12 and Playwright 1.56.1. ADR 0004's
separate proposed Activity experiment specifies React/ReactDOM 19.1.0 and
TypeScript 5.9.3; those are not fixture versions and neither set establishes
application adoption. `npm ci --ignore-scripts --offline --no-audit --no-fund`
from the fixture directory installs the already cached lockfile without
running lifecycle scripts. It does not fetch or provision Chromium.

From `research-fixtures/canvas`, `npm test` is exactly
`node --test *.test.mjs`: unit and offline diagnostic assertion tests. It does
not run the browser probe chain. The browser chain is `npm run probe` (builds,
then runs `probe.mjs`, which calls the isolated editor/clipboard subprobes) and
the separate `npm run probe:network`. Both require the pinned Playwright
managed browser already provisioned; `probe` may use `CHROMIUM_PATH` for its
ordinary fixture launch, while clipboard isolation has its own stricter
preconditions. Do not substitute a host clipboard: the clipboard probe
primes a synthetic in-process clipboard in fresh contexts and avoids reading
or writing host/user clipboard contents. A missing managed browser, unsupported
clipboard backend, or denied sandbox launch means that observation did not run.

## Probe map

| Entry point | Setup / isolated input | Observable result | Limits / question left open |
| --- | --- | --- | --- |
| `probe.mjs` via `npm run probe` | Built local fixture; synthetic canvas scene; loopback-only origin and sandboxed browser | ID/hydration, edit, viewer, creation, menu and clipboard assertions; bounded callback/error/request evidence | Local fixture only; no server authorization, Discord, physical input or editor adoption |
| `network-probe.mjs` via `npm run probe:network` | Fresh browser against exact loopback fixture plus a synthetic second loopback origin | Allowed fixture requests and blocked cross-origin request accounting | Not a production network or tenant authorization test |
| `hydration-probe.mjs` | Seeded synthetic remote scene and callback recorder | Hydration callback and retained identity observations | One local lifecycle cannot establish universal origin suppression |
| `keyboard-undo-probe.mjs` | Prepared local edit and keyboard Undo interaction | Focus/activation and resulting scene | Not accepted-intent or server-fenced undo |
| `viewer-input-probe.mjs` | Fresh writable/viewer pages and synthetic actions | Scene/callback comparison for the input matrix | Does not cover every device, assistive technology or server denial |
| `text-creation-probe.mjs` | Blank scene and synthetic text creation/removal | Created and removed scene state | Not canonical operation or collaboration behavior |
| `compound-probe.mjs` | Synthetic compound note scene/edit | Projection and rollback observations | No durable atomicity or concurrent editor proof |
| `asset-probe.mjs` | Synthetic opaque image/file metadata | Scene and asset serialization observations | No upload validation, private storage or real asset service |
| `clipboard-probe.mjs` | Fresh contexts, known synthetic text/group, seeded scene and tombstone | Trusted paste/copy events, callbacks, remapped IDs/bindings, viewer unchanged state | Clipboard backend/platform preconditions apply; malicious formats, Discord and host clipboard are out of scope |
| `context-menu-probe.mjs` | Six synthetic delete/duplicate/dismiss-wheel trials | Menu state, scene, focus and input observations | Historical diagnostic failures remain failures; not generalized menu acceptance |
| `viewer-escape.mjs` | Viewer menu and synthetic Escape event | Dismissal and focus restoration | Fixture change only; no real Activity or assistive-technology result |
| `context-menu-observations.mjs` | Offline JSON-shaped synthetic observations | Recomputed strict assertions; no browser/network | Standalone validator, not the preserved blocked collector |
| `context-menu-collection.mjs` | Browser diagnostic collection with synthetic trials | Collected observation artifact for validation | Historical collection is not a default `npm test` or CI gate |
| `canvas-snapshot-ownership.mjs` | Synthetic snapshots and ownership cases | Ownership/immutability assertions | Model-level evidence, not persistence or tenant authorization |
| `fixture-runtime.mjs` | Synthetic paths, origins and server inputs | Bounded fixture serving and runtime guards | Fixture controls do not prove production server controls |

The other `*-probe.test.mjs`, `*.test.mjs` and helper modules are reached by
`npm test`; they are not browser entry points unless explicitly named above.
Standalone diagnostics can be run directly with the fixture's installed Node,
for example `node context-menu-observations.test.mjs` or
`node --check clipboard-probe.mjs`. Check a file's imports and README/chronology
before treating it as an independent experiment; names alone do not imply that
a probe is in the default chain.

## Historical results and handoff

Use each result only at its recorded revision, operating system, runtime and
scope in the chronology. In particular, the 2026-12-24 Viewer Escape result
records 115 fixture tests, six context-menu trials, and the network controls on
its historical Node 22 / Chromium 159 run. It does not report the full
`npm run probe` clipboard chain on that revision: managed Chromium 141 was
absent locally, and hosted Node 24 CI remains pending for that revision.
Earlier hosted clipboard evidence applies only to its named older head and
runtime. No historical result is silently carried forward to this checkout.

Editor adoption, hosted reruns, the real Discord/client and accessibility
matrix, physical touch/stylus checks, server authorization/concurrency, and
final T3 verification remain pending. The issue record also names native
prerequisites; this document does not mark them satisfied.
