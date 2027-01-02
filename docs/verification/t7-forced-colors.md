# T7 forced-colors review worksheet

This is a reproducible review of the synthetic [T7 shell fixture](../../research-fixtures/t7-shell/index.html) with forced colors active. It documents what its source intends to convey and gives a keyboard-only route through focus, validation, viewer restriction, unavailable state, and save outcomes. It is not a result from an operating system, browser, Discord Activity, screen reader, or physical device. Do not infer rendered colors or assistive-technology output from this worksheet.

## Source trace

The fixture declares `@media (forced-colors: active)` and maps its existing variables to CSS system colors. It does not add a new theme or production behavior.

| Information | Fixture source | Cue that should remain when author colors are replaced | Review target |
| --- | --- | --- | --- |
| Keyboard focus | `:focus-visible, #object-editor:focus` sets a `3px` solid outline with a `3px` offset; forced-colors maps `--focus` to `Highlight`. | The focused element and its outline shape/offset, independently of the outline's author color. | Check the skip link, inputs, buttons, and focused editor heading. Record if the outline is absent, clipped, or hard to locate against system colors. |
| Panel and control boundaries | `.panel, dialog` and `button, input, .skip-link` use borders via `--border`; forced-colors maps it to `ButtonText`. | Border geometry and separation between adjacent controls or panels. | Check input edges, panel edges, and the dialog boundary. |
| Invalid field | `[aria-invalid="true"]` changes `border-color`; the field also gets `aria-describedby` pointing at `#save-error`, which has `role="alert"`. The error text names the correction. | Error association, alert text, and the field's invalid state; color is supplementary. | Submit empty note text, correct it, then submit an out-of-range position and correct it. Verify field association and visible error text at each step. |
| Viewer restriction | Viewer mode sets the visible role label to `Viewer`, status to `View only. Editing requires the editor role.`, makes both inputs `readonly`, and sets Save's `aria-disabled` value to `true`. | Role and restriction wording, read-only fields, and the control's unavailable state. | Open `?mode=viewer`; verify the restriction is understandable without color and unavailable controls remain identifiable. |
| Unavailable controls | `button[aria-disabled="true"]`, `#save[aria-disabled="true"]`, and `input[readonly]` receive background, text, and cursor declarations. Status strings describe unavailable or pending states. | Accessible labels, status wording, `aria-disabled`, and `readonly` attributes. | Inspect Save and the simulated outcome controls as their availability changes. Do not use color alone to decide whether an action is available. |
| Save outcomes | `#save-status` and `#details-status` are persistent `role="status"` regions. `setPhase` supplies ready, draft, pending, unknown, retry, saved, rejected, viewer, and unavailable messages. | Text status and semantic status region, including the word “simulated” for a receipt. | Follow pending, interrupted, reconnected, accepted, and rejected transitions below. |
| Dialog | `#details-dialog` is a named native `dialog`; `#details-close` has `autofocus`. Its key handler keeps Tab navigation on Close. | Dialog name, control name, and focus position. | Open with Board details, check keyboard focus and the dialog's content, then close and check where focus returns. Native Escape and restoration details need real-browser observation. |

The worksheet treats these as color-independent cues: text, labels, field associations, roles, read-only and unavailable attributes, control geometry, and focus location. Borders and outlines can still be helpful after the system substitutes their colors. A status region or attribute in source does not prove that a particular assistive technology announced it.

## Keyboard-only walkthrough with system colors active

Use a fresh local copy of the fixture. Enable the operating system's forced-colors/high-contrast setting using the platform's normal accessibility controls, then open the fixture with the browser's actual forced-colors environment. Do not use emulation as evidence of OS rendering. Record platform, browser and versions, and whether the browser reports `(forced-colors: active)`. If the environment cannot provide real system colors, mark the visual portion **BLOCKED**; source checks are still useful but are not a substitute.

Start with the fixture URL without a query or fragment. Keep hands off the pointer after loading. Tab to **Board details** first and complete the dialog check in step 1. Then reload the fixture to restart the keyboard route. Tab to **Skip to note editor**, activate it, and continue with Tab through **Note text**, **Horizontal position**, and **Save note**. Record the focused control and visible outline at each step. The fixture's skip link and workspace are initially hidden until its local script selects editor or viewer mode.

| Step | Keyboard action | Source-backed expected state to inspect |
| --- | --- | --- |
| 1. Focus and dialog | From the fresh fixture, Tab to **Board details** before using the skip link. Activate it. Tab and Shift+Tab; press Escape; reopen and activate **Close**. Reload before continuing to step 2. | The dialog has the name “Board details”; focus should be visibly locatable. The fixture's key handler keeps Tab on Close. Record actual Escape handling and focus restoration; they are browser observations, not proven by source. Reloading restarts the route because the skip target is after Board details in document order. |
| 2. Invalid text | Tab to **Note text**, clear it, Tab to **Horizontal position**, set `101`, then Tab to **Save note** and press Enter. | Text validation runs first. Focus is sent to Note text, with `aria-invalid="true"` and `aria-describedby="save-error"`; alert text is “Enter 1 to 80 characters of note text.” Accepted revision remains `0`. Inspect the system-color border and the message; do not rely on red. |
| 3. Correct text | Replace Note text with `Review note`, Tab to Save note, press Enter. | Position is still `101`. Position validation now focuses Horizontal position, links that field to the alert, and says “Enter a whole-number position from 0 to 100.” Accepted revision remains `0`. The fixture clears prior field error attributes on input before revalidating on submit. |
| 4. Correct position and save | Set position to `35`, Tab to Save note, press Enter. | Status becomes “Waiting for a simulated receipt.” Inputs become read-only and Save is unavailable (`aria-disabled="true"`). The accepted revision stays `0` until a simulated receipt is returned. |
| 5. Interrupted outcome | Tab through the revealed **Interrupt connection** and **Reconnect** controls; activate Interrupt, then Reconnect. From Reconnect, press Shift+Tab repeatedly until **Retry save** receives focus. | Status changes to “Connection interrupted. Save outcome unknown.” and then “Reconnected. Retry the same save to confirm its outcome.” The same draft is retained. Check that text and unavailable states remain clear without color. Retry save is earlier in document order than Reconnect. |
| 6. Accepted outcome | Activate focused **Retry save**, then Tab to **Return accepted receipt** and activate it. | Status reports “Saved revision 1 (simulated).” and accepted revision becomes `1`. This is fixture simulation, not evidence of a durable save. |
| 7. Confirmed rejection | In a fresh editor fixture, change a field, submit, then activate **Return confirmed rejection**. | The draft is retained, the status identifies the rejected state, and the alert explains that the simulated save was rejected. Check that alert text and focus are perceivable without the author error color. |
| 8. Viewer and unavailable | Open a fresh `?mode=viewer` fixture. Tab through the visible controls. For the unavailable case, open a fresh `?mode=unavailable` fixture. | Viewer status and role text explicitly say view-only/Viewer; inputs are read-only and Save is unavailable. The unavailable fixture says “Board unavailable.” and “A simulated prerequisite is unavailable.”; it does not expose the workspace. Check text, boundaries, and focus location. |

For each step note whether a system-colored outline and border can be distinguished from surrounding controls, whether text stays legible, and whether any state depends on a color difference alone. Record actual speech separately if a screen reader is used; never infer speech from the DOM.

## Observation record

Complete one record per environment. Mark each case **NOT RUN**, **PASS**, **FAIL**, or **BLOCKED** and attach a redacted local artifact or issue link for a finding. “Pass” here means only that this documented review was observed in the recorded environment; it is not WCAG conformance or platform-wide acceptance.

```text
Date / reviewer:
Fixture full commit SHA and working-tree state:
OS / version / forced-colors setting:
Browser / version / actual forced-colors signal:
Display / viewport / zoom:
Keyboard path and focus-outline observations:
Field borders, dialog/panel boundaries, and text observations:
Viewer and unavailable-control observations:
Save pending / unknown / retry / accepted / rejected observations:
Screen reader / version / actual words and timing (or NOT RUN):
Outcome by step: NOT RUN / PASS / FAIL / BLOCKED:
Finding / owner / evidence:
```

## Static evidence and limits

The companion Python test, `tests/research/test_t7_forced_colors.py`, checks the fixture's actual selector, CSS system-color mappings, relevant element IDs and attributes, state strings, and worksheet coverage. Mutated copies verify that the check notices removed alert/status semantics, readonly state, field associations, restriction wording, focus outline, and system-color mapping. It reads source only; it does not execute fixture JavaScript or render CSS.

The CSS `forced-colors` media feature and system color keywords are defined by the [W3C CSS Color Adjustment Module Level 1](https://www.w3.org/TR/css-color-adjust-1/), accessed 2026-12-30. The fixture's rules establish only author intent. Actual color substitution, contrast, outline rendering, browser keyboard behavior, native dialog behavior, and speech output remain unobserved until a reviewer runs this worksheet with real system colors, browser and assistive technology. Integrated Discord clients, physical devices, UX review, hosted CI, and T7 acceptance remain pending.
