# Field recovery companion to K5

This is a pending manual check for [K5 / SR5](t7-accessibility-scenarios.md) of the [synthetic shell](../../research-fixtures/t7-shell/index.html), not accessibility acceptance. The expectations below come from its markup and event handlers, not an observed browser or screen reader run. Use a fresh local editor tab without a query or fragment and JavaScript enabled. Starting accepted values are `Planning note`, `20`, revision `0`. The note field is `note-text`, the position field is `note-x`, the submit button is `save`, the alert is `save-error`, and the accepted revision display is `accepted-revision`. Position is a required number with min 0, max 100 and step 1; the fixture's submit handler also requires an integer. The Save button uses `aria-disabled` rather than the native disabled attribute.

Use keyboard only: Tab to each control, select and replace its contents, and Tab to Save and press Enter when asked to submit. Observe visible focus. The table describes expected state **after** each action; neither attribute means it is absent from both fields. In every row until a simulated accepted receipt, the accepted note remains Planning note / 20 / revision 0. The fixture clears the alert and both fields' `aria-invalid` and `aria-describedby` on *any* input, even when the other field remains invalid. It validates text first on submit. An enabled Save indicates a changed draft, not that the draft is valid.

| Step | Action | Expected focus, field associations, alert, save and accepted revision |
| --- | --- | --- |
| 1 | Set both | Clear `note-text` and set `note-x` to `101`. Focus stays on position while editing; neither field has either attribute, alert is empty. Save is available (`aria-disabled="false"`); revision `0`. |
| 2 | Submit both invalid | Focus moves to `note-text`. Only it has `aria-invalid="true"` and `aria-describedby="save-error"`; position has neither. Alert: **Enter 1 to 80 characters of note text.** Save remains available; revision `0`. |
| 3 | Correct text only | Enter `Review note` in `note-text`, leaving `101`. Focus stays on text; both attributes disappear from both fields and alert clears, although position is still invalid. Save remains available; revision `0`. |
| 4 | Submit position invalid | Focus moves to `note-x`. Only it has `aria-invalid="true"` and `aria-describedby="save-error"`; text has neither. Alert: **Enter a whole-number position from 0 to 100.** Save remains available; revision `0`. |
| 5 | Correct position | Set `note-x` to `35`. Focus stays on position; both attributes are absent from both fields and alert is empty. Save remains available; revision `0`. Do not submit. |
| 6 | Restore originals | Restore text to `Planning note` and position to `20`. Focus stays in the field being edited; both attributes remain absent and alert empty. Once both values match, Save becomes unavailable (`aria-disabled="true"`), status is Ready to edit, and revision remains `0`. Activating unavailable Save changes nothing. |
| 7 | Fractional control | From the restored state set position to `0.5`, then submit. Save was available for the draft; focus moves to `note-x`, which alone has `aria-invalid="true"` and `aria-describedby="save-error"`. The whole-number alert above appears, Save remains available, revision remains `0`. Restore position to `20`; the input clears the alert and attributes and makes Save unavailable again. |
| 8 | Endpoint controls | Independently reset to a fresh editor for each endpoint `0` and `100`. Set position to that endpoint and submit. Save is available before submission; no field error or association appears. After submission status is Waiting for a simulated receipt, Save is unavailable, fields are read-only and accepted revision remains `0`; focus remains on Save until moved by the tester. Activate Return accepted receipt: accepted position becomes the chosen endpoint and revision `1`, with Save unavailable. Focus is on the receipt control after keyboard activation. Reset for the other endpoint. |

Receipt actions are local simulations, not evidence of durable saving. Check both endpoints independently so one receipt does not alter the other's baseline. The precise focus after ordinary typing and activation should be recorded; unexpected movement is a finding. A field association or alert in the DOM does not establish that it was spoken.

## Recording: keyboard

Copy for each run. Record each numbered step, actual focus and focus indicator, attribute/alert state, Save availability and accepted revision; include discrepancies and redacted defect links.

```text
Date / tester:
Full fixture revision and dirty state or artifact hash:
OS / version, device and keyboard:
Browser / version, viewport and zoom:
Step-by-step keyboard observations:
Outcome: NOT RUN / PASS / FAIL / BLOCKED
Defect / owner / evidence:
```

## Recording: actual spoken feedback

Repeat independently with a real screen reader. Record actual words, silence, timing, interruptions and focus for each step; do not infer speech from the alert or attributes.

```text
Date / tester:
Full fixture revision and dirty state or artifact hash:
OS / device / browser and versions:
Screen reader / version / mode / settings:
Step-by-step spoken feedback and timing:
Outcome: NOT RUN / PASS / FAIL / BLOCKED
Defect / owner / evidence:
```

## Local evidence and open acceptance

Fixture source reviewed at base SHA `d3b819272681b6cbb3c96056c7c7768753682cf2`; the added guide and test are uncommitted changes relative to that base during the test. On 2026-12-28, Linux and Python 3.12.3 ran `python3 -B -m unittest discover -s tests/research -p test_t7_field_recovery.py`; both tests passed. The initial test-first run failed because the guide did not yet exist. The unittest checks guide references, ordered steps, examples, constraints and error strings against fixture source, including stale-reference negative cases. It does not execute JavaScript or prove the interactions or announcements. Human keyboard and screen-reader observations, independent UX review, hosted CI and acceptance remain pending. The Discord environment owner and accessibility reviewer must verify real clients, devices and assistive technology; the local fixture does not establish runtime behavior or WCAG conformance. Maintainer coordination and required review remain open.
