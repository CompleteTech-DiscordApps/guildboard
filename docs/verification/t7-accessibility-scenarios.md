# T7 manual accessibility scenarios

For [GB-T7.04.02.T1 (#256)](https://github.com/CompleteTech-DiscordApps/guildboard/issues/256). These are **pending human checks**, not a claim of accessibility acceptance. The [T7 shell contract and fixture](../workstreams/T7.md#gb-t7s1-v1-shell-presentation-contract) specifies the expected behavior. The shell is a synthetic local model, not the Discord Activity, canvas integration, server authorization or durable storage. Use synthetic content only. The [canvas feasibility record](../research/canvas-feasibility.md) covers a separate editor fixture.

## Setup and recording

1. Check out the revision under review. Record the full `git rev-parse HEAD` and whether `git status --short` is clean; if modified, record the diff or artifact hash. Open [shell index.html](../../research-fixtures/t7-shell/index.html) locally in a browser with JavaScript enabled. Reload before each case; use only the exact query shown. Initial editor state is Sample board, Editor, Accepted note “Planning note”, horizontal position 20, revision 0 and “Ready to edit.” No service is contacted by the fixture.
2. Perform keyboard cases with no mouse or touch after the browser has placed focus in the page. Use Tab, Shift+Tab, Enter, Space and Escape as indicated; record actual focus and visible focus indicator. For screen reader cases repeat with a real screen reader enabled, using its normal navigation and interaction modes; record exact spoken output or absence, including timing and interruptions. Names and status text below are fixture expectations, not a promise of identical speech across combinations.
3. Repeat the editing and dialog tasks with a single pointer (mouse, touch or equivalent), activating controls individually and using the native on-screen keyboard if needed. Do not drag. Record the device and input method. A keyboard-only pass does not establish touch or screen-reader behavior.
4. Mark each case pass, fail, blocked or not run in the form below. If a setup, input, announcement or focus outcome differs, capture the exact step, expected and observed results and link a defect. Do not include private board data or credentials. Reset between cases; stop and mark blocked if the fixture or AT cannot be operated.

## Tasks and expected results

| ID | Start, actions and expected result | Source to check |
| --- | --- | --- |
| K1 / P1: edit without dragging | Fresh editor. Tab to **Skip to note editor**, Enter: focus moves to the **Note editor** heading. Tab to **Note text**, replace with `Review note`; Tab to **Horizontal position**, replace 20 with 35; Tab to **Save note**, Enter. Alternatively use one pointer to select both fields and activate Save note. Names match the visible labels; status changes from **Unsaved draft.** to **Waiting for a simulated receipt.** Accepted note remains Planning note, 20, revision 0. Activate **Return accepted receipt**: status becomes **Saved revision 1 (simulated).** and accepted note becomes Review note, 35, revision 1. For K1, confirm visible focus as you move through the controls and that status changes do not unexpectedly move focus. For P1, verify each action works with one pointer and record any unexpected focus movement; a pointer click need not show a focus indicator. | [Markup and event handlers](../../research-fixtures/t7-shell/index.html); [keyboard and receipt tests](../../research-fixtures/t7-shell/shell.test.mjs) |
| K2 / SR2: viewer | Reload with `?mode=viewer`. For K2, Tab through **Skip to note editor**, **Board details**, **Note text**, **Horizontal position** and **Save note** in that order. On a fresh page, activate **Skip to note editor** to focus the **Note editor** heading; check **Accepted note** as visible content. For SR2, use heading or browse navigation to read **Accepted note** and **Note editor**, then navigate the controls. Expect Viewer and **View only. Editing requires the editor role.**, accepted Planning note / 20 / revision 0, read-only inputs and Save note announced unavailable/disabled. Attempt text entry and activate Save note: values and revision remain unchanged. Navigation and Board details remain available; no simulated outcomes controls are exposed. Record actual announcements and focus. This is UI feedback, not a server authorization test. | [Viewer test](../../research-fixtures/t7-shell/shell.test.mjs); [contract](../workstreams/T7.md#versioned-state-and-errors) |
| K3 / SR3 / P3: dialog | Fresh editor. Tab to **Board details** and activate with Enter; repeat from a fresh page using a single pointer. Expect a dialog named **Board details**, initial focus on **Close**. With keyboard, Tab and Shift+Tab each remain on Close. Escape returns focus to Board details. Reopen and activate Close; focus returns to Board details. Record the dialog and control announcements and keyboard visible focus; for pointer use, record any unexpected focus movement. | [Dialog test](../../research-fixtures/t7-shell/shell.test.mjs) |
| SR4: unconfirmed, retry and saved | Fresh editor with screen reader. Change Note text to `Review note`, activate Save note. Expect the persistent status region to announce **Waiting for a simulated receipt.** Activate **Interrupt connection**: expect **Connection interrupted. Save outcome unknown.** Accepted revision remains 0; no saved claim. Activate **Reconnect**: expect **Reconnected. Retry the same save to confirm its outcome.** Activate **Retry save**, then **Return accepted receipt**: expect waiting then **Saved revision 1 (simulated).** and accepted Review note. Record actual speech, its timing and focus after each activation; absent or misleading announcements are defects. | [Receipt and retry test](../../research-fixtures/t7-shell/shell.test.mjs); [state contract](../workstreams/T7.md#versioned-state-and-errors) |
| K5 / SR5: invalid and rejected | Fresh editor. Clear Note text, activate Save note: focus returns to **Note text**, associated alert says **Enter 1 to 80 characters of note text.** and accepted revision remains 0. Enter `Review note`, submit, then activate **Return confirmed rejection**: status **Draft retained.**, alert **The simulated save was rejected. Review the draft and submit it again.** Draft remains editable and accepted note remains unchanged. Record focus and actual alert announcement. | [Validation and rejection tests](../../research-fixtures/t7-shell/shell.test.mjs) |
| K6 / SR6: unavailable | Reload with `?mode=unavailable`. Expect **Board unavailable.** and alert **A simulated prerequisite is unavailable.** Navigate the page: note, editing and Board details controls are absent from visible and accessible views. Record actual names, announcement and focus. | [Unavailable test](../../research-fixtures/t7-shell/shell.test.mjs) |
| K7: narrow reflow | Fresh editor at a 320 CSS-pixel-wide viewport, 100% zoom. Enter a draft without saving, leave focus in Note text, then resize across 48rem and back. Expect the outline and form to stack below 48rem and display in two columns at or above it, without horizontal page scrolling or clipped controls. Draft and focused control persist; Tab through every control with visible focus. Record viewport dimensions, zoom and any overflow. Repeat at a wider viewport and at increased zoom, recording effective CSS viewport. | [Responsive test](../../research-fixtures/t7-shell/shell.test.mjs); [T7 layout](../workstreams/T7.md#layout-controls-and-focus) |
| K8 / P8: reduced motion | Enable the OS or browser reduced-motion preference and reload the fresh editor. Repeat editing, opening and closing Board details, and receipt actions using keyboard and one pointer. Expect these fixture interactions to remain usable and static, with the expected status outcomes. Check visible focus during keyboard navigation and record unexpected focus movement for either input method; a pointer click need not show a focus indicator. Record setting, motion observed and any inaccessible transition. This does not test motion in a real canvas or Discord. | [Theme/motion test](../../research-fixtures/t7-shell/shell.test.mjs); [fixture styles](../../research-fixtures/t7-shell/index.html) |

The [shell automated browser cases](../../research-fixtures/t7-shell/shell.test.mjs) exercise focus, responsive layout, contrast tokens, state transitions and viewer/unavailable behavior; they do not replace these human observations. Run with Node 24 and a local Chrome: `CHROME_BIN=/path/to/chrome node --test research-fixtures/t7-shell/shell.test.mjs` from the repository root; record browser version, environment and result. The [canvas fixture instructions and automated probes](../research/canvas-feasibility.md#reproducible-local-fixture) are separate.

## Canvas Undo: compare the pinned finding

The [2026-11-17 programmatic-focus probe](../research/canvas-feasibility.md#undo-button-keyboard-probe-2026-11-17) found that Enter moved focus away from the enabled **Undo** button without removing the prepared edit; after a pointer click, Control+Z removed it. Its pinned local environment was Excalidraw 0.18.1, Playwright 1.56.1 and Chromium 155.0.8059.84. The later [ordinary keyboard navigation probe](../research/canvas-feasibility.md#ordinary-keyboard-navigation-to-undo-2026-11-17) recorded Enter removing the edit and focusing the body, while Space retained the edit and Undo focus. The setups differ; neither proves accessible accepted-intent Undo. Inspect the [probe](../../research-fixtures/canvas/keyboard-undo-probe.mjs) and run the documented canvas command for a new automated observation. Record its revision and environment separately. A human keyboard and screen-reader check of the actual integrated history control remains pending; T3/T4 and [#99](https://github.com/CompleteTech-DiscordApps/guildboard/issues/99) own history behavior and remediation, with T7 accessibility review.

## Evidence form

Copy one form per case, input method and environment. Pending means no observation has been made, not a pass.

```text
Case ID / input method:
Date and tester:
Fixture path and full git revision / dirty state or artifact hash:
OS and version; device and physical input:
Browser and exact version; viewport CSS dimensions and zoom:
Screen reader / assistive technology and exact version, mode and settings (or none):
Reduced-motion setting, if relevant:
Host: local fixture or Discord client (platform and exact version):
Starting state / query:
Steps actually performed:
Expected focus, name, status and accepted state:
Observed focus, name, exact announcement and accepted state:
Outcome: PASS / FAIL / BLOCKED / NOT RUN
Defect link, severity, owner and reproduction evidence (redacted):
```

| Combination / follow-up | Status and owner |
| --- | --- |
| Human keyboard, screen reader and single-pointer runs of these local cases | Pending; UX & Accessibility reviewer records each environment and defects. |
| Actual Discord desktop, web, iOS and Android, including physical devices and AT | Pending; Discord environment owner supplies a registered non-production Activity and devices, with UX & Accessibility reviewer. Local fixture results cannot establish these outcomes. |
| Supported client, device and AT combinations, compact mode and safe areas | Pending #228 and T7 research/acceptance; this guide sets no support matrix. |
| Remediation of shell accessibility defects | T7 / Activity engineering; track defects with reproduction and re-run affected cases. |
| Canvas keyboard, screen reader and history defects | T3/T4 and #99 with T7 review; no canvas remediation is implemented here. |
| Integration, release evidence and independent review | T12/T13 and required reviewers; maintainer coordinates live issue, dependency, review and merge gates. |
