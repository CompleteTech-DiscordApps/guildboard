# T7 manual text spacing, zoom and reflow exercise

For **GB-T7.04.02.T1 (#256)**. This is a reproducible local exercise for the
synthetic T7 shell at [`research-fixtures/t7-shell/index.html`](../../research-fixtures/t7-shell/index.html).
It records observations; it does not claim WCAG conformance, Discord behavior,
or accessibility acceptance. No human observations have been made: human review
is pending.

## Setup and temporary text-spacing override

1. From the repository root, record `git rev-parse HEAD`, `git status --short`,
   OS, browser and full browser version. Serve or open the local fixture only;
   use synthetic text and no Discord account or service. Start each trial in a
   fresh tab at 100% browser zoom with no query or fragment. The fixture starts
   with accepted note “Planning note”, horizontal position 20 and revision 0.
2. In that tab, open browser developer tools, select the Console for the fixture
   page, and run this temporary style injection. It sets the WCAG 2.2 text
   spacing values: line height `1.5`, paragraph spacing `2em`, letter spacing
   `0.12em`, and word spacing `0.16em`.

   Fixture control references: [`#note-text`](../../research-fixtures/t7-shell/index.html#note-text),
   [`#note-x`](../../research-fixtures/t7-shell/index.html#note-x),
   [`#save`](../../research-fixtures/t7-shell/index.html#save),
   [`#save-status`](../../research-fixtures/t7-shell/index.html#save-status),
   [`#save-error`](../../research-fixtures/t7-shell/index.html#save-error),
   [`#accept`](../../research-fixtures/t7-shell/index.html#accept),
   [`#board-details`](../../research-fixtures/t7-shell/index.html#board-details),
   [`#details-dialog`](../../research-fixtures/t7-shell/index.html#details-dialog),
   and [`#details-close`](../../research-fixtures/t7-shell/index.html#details-close).

   ```js
   const style = document.createElement("style");
   style.id = "manual-text-spacing-override";
   style.textContent = `
     * {
       line-height: 1.5 !important;
       letter-spacing: 0.12em !important;
       word-spacing: 0.16em !important;
     }
     p { margin-block-end: 2em !important; }
   `;
   document.head.append(style);
   ```

3. Verify in the Elements/Styles panel that the style element is present and
   active. Do not save it to the fixture, browser profile, or a shared stylesheet.
   If the browser blocks console access or the override does not apply, record
   the trial as blocked and why.
4. To reset between trials, remove the temporary style override with
   `document.getElementById("manual-text-spacing-override")?.remove()`, reload
   the fixture, restore browser zoom to 100%, clear any query/fragment, and
   confirm the initial accepted note and revision. Then inject the override
   again. This also clears simulated drafts, pending receipts and dialog state.
   The fixture’s pending status text is **Waiting for a simulated receipt.**
   Its empty-note validation message is
   **Enter 1 to 80 characters of note text.**

## Trial A: text spacing at normal zoom

Keep browser zoom at 100% and use the default viewport. Apply the override, then
repeat each row from a fresh fixture state. For the long valid note, enter a
printable note of exactly 80 characters in **Note text** and a valid horizontal
position; confirm the fixture accepts it. For the validation error, clear **Note
text** and submit **Save note**. For the pending save, enter valid content,
submit, and leave the fixture waiting for **Return accepted receipt**. For the
open details dialog, activate **Board details** and leave the dialog open. The
pending-save and dialog states are separate runs.

Use Tab and Shift+Tab in each state. Record whether text or controls clip, focus
is obscured by content or the viewport, or any control becomes unreachable,
covered, or unusable. In the dialog, check its title, **Close** control, and
keyboard containment. Do not infer a pass from sight alone; record the actual
focus and accessible control names if a screen reader is available.

| State | Expected: clipping, focus, controls | Observed: clipping, focus, controls | Result / evidence |
| --- | --- | --- | --- |
| Long valid 80-character note | No clipped note or form text; visible focus stays unobscured; Note text, Horizontal position, Save note and Board details remain reachable and usable. |  | Pending human review |
| Validation error after empty Note text submit | Error text remains readable; focus on Note text is visible and unobscured; Note text and Save note remain reachable and usable. |  | Pending human review |
| Pending save before simulated receipt | Pending status remains readable; focus is visible and unobscured; Return accepted receipt and Board details remain reachable and usable. |  | Pending human review |
| Board details dialog open | Dialog title and body remain readable; focus remains visible inside the dialog; Close is reachable and usable. |  | Pending human review |

## Trial B: browser zoom

Reset to a fresh tab and apply the override. Keep the viewport dimensions fixed
and record them in CSS pixels. Run the same four states at 100% and then at 200%
browser zoom. At each zoom setting, check the same clipping, focus and control
criteria above; also record whether the page can be used without two-dimensional
scrolling. Run 400% as a separate observation when the browser permits it, noting
the effective CSS viewport rather than treating zoom as a narrow-viewport trial.
Do not change the fixture viewport to produce the zoom result. Record each zoom
level separately:

| Zoom | Viewport CSS dimensions | State | Expected result | Observed result | Clipped content / obscured focus / inaccessible controls | Outcome |
| --- | --- | --- | --- | --- | --- | --- |
| 100% |  | Long valid note | All text and controls usable; no clipped content or obscured focus. |  |  | Pending human review |
| 200% |  | Long valid note | All text and controls usable; no clipped content or obscured focus. |  |  | Pending human review |
| 400% (if available) |  | Long valid note | All text and controls usable at the recorded effective CSS viewport. |  |  | Pending human review |
| 100% / 200% / 400% |  | Validation error, pending save and open details dialog; record each state separately. | Same checks as Trial A at each zoom. |  |  | Pending human review |

## Trial C: narrow viewport at 100% zoom

Reset the tab, set browser zoom to 100%, set the viewport to **320 CSS px wide**,
and apply the override. Record viewport height as well. Run the same four states
from Trial A, including the open dialog. Check both horizontal and vertical
scrolling, clipped content, focus visibility, and whether every control can be
reached and activated. Then increase the viewport width across the fixture’s
48rem layout breakpoint and return to 320 CSS px; confirm the draft and current
focus survive resize where the fixture permits it. This is a viewport resize
trial; do not use browser zoom to reach 320 CSS px.

| Viewport CSS dimensions / state | Expected result | Observed result | Clipped content / obscured focus / inaccessible controls | Outcome |
| --- | --- | --- | --- | --- |
| 320 px wide / long valid note | Text wraps; no clipped content or two-dimensional scrolling; focus and all controls remain usable. |  |  | Pending human review |
| 320 px wide / validation error | Error stays readable; invalid Note text focus remains visible; controls remain reachable and usable. |  |  | Pending human review |
| 320 px wide / pending save | Pending status stays readable; focus and receipt control remain reachable and usable. |  |  | Pending human review |
| 320 px wide / details dialog | Dialog content wraps; focus stays visible inside; Close remains reachable and usable. |  |  | Pending human review |
| Resize across 48rem and back | No clipped content; draft and focused control persist; controls remain reachable. |  |  | Pending human review |

## Observation record and limits

For each run, record date and tester, full revision and dirty state, OS, browser
and exact version, zoom, viewport CSS dimensions, state, steps, keyboard or
pointer method, expected and observed results, outcome, and a redacted defect
reference if needed. Leave observed fields blank until a person performs the
trial. Record “not run” or “blocked” with the reason instead of treating an
unobserved expectation as a result. Human keyboard and screen-reader review is
pending; this guide itself supplies no observations.

This local shell exercise covers only fixture-level layout and control access.
It does not prove the integrated Activity, screen-reader announcements, actual
Discord clients, mobile devices, or WCAG conformance. The applicable T12 matrix
has blocked `accessibility-*` real Discord rows for keyboard, manual assistive
technology and screen-reader checks under GB-T13.G3; those rows require
candidate-scoped support and qualifying platform evidence. Hosted CI and
real-client review remain pending with the responsible Quality Engineering,
Discord environment and UX & Accessibility owners.
