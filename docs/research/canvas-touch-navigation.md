# Synthetic touch navigation continuation, 2026-12-26

GB-T3.R1 / #98 remains open. This is a bounded research probe, not a product gesture policy or evidence of server authorization. ADR 0004 treats viewport as ephemeral; no runtime contract is changed. The fixture uses Excalidraw 0.18.1, React 18.3.1 and Playwright 1.56.1 from its lockfile, with Chromium 141.0.7390.37 (Playwright build 1194). The fixture implementation and its installed packages are the source for the scene API and captured callbacks; this experiment establishes no general browser or Excalidraw behavior beyond a completed run.

## Method

Run from `research-fixtures/canvas` with Node 24, a sandbox-capable Chromium host and the pinned lockfile:

```sh
npm ci --ignore-scripts
npx --no-install playwright install chromium
npm run build
node --test --test-concurrency=2 touch-navigation-probe.test.mjs
node touch-navigation-probe.mjs
node network-probe.mjs
```

The standalone probe uses the existing loopback launcher, sandboxed browser options, environment precondition and exact-origin route guard; each trial gets a fresh touch-enabled context with service workers blocked. The scene contains a visible rectangle and a deleted rectangle. In viewer mode, Chromium DevTools Protocol `Input.dispatchTouchEvent` sends two simultaneous contacts translated by 80 by 40 CSS pixels; a fresh writable trial selects freehand and sends the same path with one contact. The probe records trusted touch starts, moves and ends, full scene including tombstones, callbacks and separate scroll/zoom snapshots. Event and callback arrays have fixed bounds and overflow fails the run. The writable trial must produce a new freehand element and a callback containing it, proving the capture can detect an edit; the original elements must remain intact. Viewer scene and every callback scene must equal the initial scene. Viewport movement is reported independently and an unchanged viewport is a reported failed gesture, not a passing navigation claim. Page errors and blocked requests fail the run. Browser, contexts and server close on exits; waits have finite timeouts or fixed durations.

Protocol reference: Chrome DevTools Protocol, `Input.dispatchTouchEvent`, https://chromedevtools.github.io/devtools-protocol/tot/Input/#method-dispatchTouchEvent (access reference 2026-12-26); Playwright `browser.newContext` touch option and `browserContext.route`, https://playwright.dev/docs/api/class-browser#browser-new-context and https://playwright.dev/docs/api/class-browsercontext#browser-context-route (access reference 2026-12-26). This experiment uses CDP injection, not physical fingers. The cited protocol documentation describes the interface; it does not establish a result for this run.

## Local result and limitations

On 2026-12-26, at base `b771ad89af2d4c0a20dd4a69b1642e4fc1509d1d` plus this uncommitted probe, Ubuntu 24.04.5, Node 24.24.0 and npm 11.21.3, the fixture's locked install and build passed; all 119 fixture unit tests passed, including four synthetic observation-check tests. Browser installation succeeded but reported missing host libraries. The first standalone launch failed on those missing libraries. After extracting the relevant Ubuntu library packages into a temporary directory and setting `LD_LIBRARY_PATH`, Chromium still exited before any page or gesture: `No usable sandbox`. No navigation, drawing control, callbacks, scene or network result was observed locally. The sandbox was not disabled. The separate browser network probe was therefore not run. A sandbox-capable host must run both commands and retain their output before claiming a touch result. The new standalone entry is not part of the existing default browser runner.

The tests use fabricated observations and verify the validator, not browser behavior. A fresh independent functional/canvas review and live maintainer coordination, PR checks and acceptance remain pending; there is no GitHub or independent reviewer access in this job. Physical touch and stylus pressure, real Discord clients, device/OS coverage, accessibility, and product gesture policy require later work by the canvas and verification owners. No deployment, canonical mutation, collaboration or persistence claim follows from this probe.
