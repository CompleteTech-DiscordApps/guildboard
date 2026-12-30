# T13 input alternatives: switch methods during an edit

**Stable ID:** `GB-T7.03.02.T1` (#249)  
**Evidence level:** offline fixture instructions and source-parsing checks; participant, assistive-technology and physical-device outcomes are **not run**.

This exercise follows a synthetic edit when dragging is impractical, touch is interrupted, or focus moves away from a draft. It uses two existing local experiments: the T7 shell and the T7 outline prototype. They model presentation only. Their simulated receipts are not server durability, permission enforcement, or proof that an equivalent action exists in the product.

## Before each run

Record the full candidate commit (`git rev-parse HEAD`), dirty state, date, browser and version, viewport, zoom, input method, and any assistive technology and version. Open the named fixture locally in a fresh tab. Use synthetic values only. Keep each fixture and input method as a separate run; do not combine results from shell and outline.

Use the visible labels and control names as written below. Record the actual focus destination and visible focus after every switch. A visible status string is not evidence that a screen reader announced it. Record exact speech and timing only when an assistive technology run is actually performed.

## Run A — T7 shell, field edit without a drag

**Fixture:** [`research-fixtures/t7-shell/index.html`](../../research-fixtures/t7-shell/index.html), default editor mode. The static markup labels the fields **Note text** (`note-text`) and **Horizontal position** (`note-x`), and names the submit control **Save note** (`save`).

1. Start with accepted content **Planning note**, horizontal position `20`, revision `0`. Activate the fields using Tab and Enter/Space as appropriate, or one pointer at a time. Do not drag.
2. Enter `Review note` in **Note text** and `35` in **Horizontal position**. Before a receipt, the form holds the draft while the accepted display remains **Planning note / 20 / revision 0**. Record the status and confirm that the accepted display has not changed.
3. Move focus away from **Horizontal position** to **Board details** (`board-details`) and back. If the dialog opens, **Close** (`details-close`) returns to the board details control in the fixture. Record whether both draft values remain. If focus leaves the page or the field cannot be reached, stop this branch, preserve the values, and mark it blocked or failed; do not infer a save.
4. If continuing the synthetic receipt branch, activate **Save note** and then **Return accepted receipt** (`accept`). The expected fixture result is accepted **Review note / 35 / revision 1** with **Saved revision 1 (simulated).** This is planned fixture behavior only; the exercise does not send or persist an application edit.

For an interrupted variant, repeat from a fresh tab. After the draft is entered, activate **Save note** and then **Interrupt connection** (`interrupt`) before any receipt. The fixture presents an unknown outcome; accepted content stays at **Planning note / 20 / revision 0**. **Reconnect** (`reconnect`) permits the fixture's retry path, but does not establish a real reconnect or receipt. Stop before **Return accepted receipt** if the question is whether the save outcome is known. Record the draft, accepted values and status separately.

## Run B — outline prototype, switch between keyboard and pointer

**Fixture:** [`docs/research/t7-outline-prototype.html`](../research/t7-outline-prototype.html). Named controls include **Object text** (`object-text`), **Horizontal position** (`object-x`), **Vertical position** (`object-y`), **Queue local change** (`queue`) and the fixture controls **Simulate accepted receipt** (`accept`) and **Simulate rejection** (`reject`).

1. Confirm the initial accepted **Kickoff note** values: `Agree on the board goal.`, `40`, `80`. Use the object list and fields as the no-drag path. Change the fields to `Kickoff revised`, `50`, `90`.
2. Record **Local draft changed; not queued or accepted.** The object list remains at its original accepted values. Move focus from **Object text** to **Queue local change** with the keyboard. If focus moves unexpectedly, record the control that received it, then use the object list to return to the named object and check whether the three draft values remain.
3. To rehearse an input-method switch, activate the fields individually with one pointer and enter the same synthetic values (an on-screen keyboard may be used if available). No dragging is required to select an object or edit the labeled fields. If pointer/touch or an on-screen keyboard is unavailable, stop that branch as blocked; do not substitute a desktop pointer result for touch evidence.
4. If continuing, activate **Queue local change**. Expected fixture status: **Change pending; no accepted receipt.** The accepted object list still shows `Agree on the board goal.`, `40`, `80`; the pending draft is `Kickoff revised`, `50`, `90`. A pending change is not an accepted edit.
5. Rehearse interruption in a fresh branch: edit and queue, then use **Disconnect** (`disconnect`). The fixture says the outcome remains unconfirmed and preserves the draft. Stop before **Simulate accepted receipt** or **Simulate rejection** if the outcome is still unknown. Reconnection (`reconnect`) alone does not resolve it; **Verify writer** (`verify`) is a local fixture control, not real authority. **Revoke editing** (`revoke`) is a separate synthetic branch: it preserves an unconfirmed draft but does not prove a real permission change.
6. In separate fresh branches, use **Simulate accepted receipt** or **Simulate rejection**. Acceptance updates the fixture's accepted values to `Kickoff revised / 50 / 90`; rejection leaves the original accepted values and preserves the draft for correction. These are alternative planned fixture outcomes, not application behavior verified against a server.

## Stop points and observations

| Situation | Record | Safe stopping point |
| --- | --- | --- |
| Dragging is impractical | Which labeled field or named object was reached by keyboard or individual pointer actions; draft and accepted values | Stop if no equivalent field action is available. Do not imply that dragging was performed. |
| Touch is interrupted or unavailable | Last visible control, focus destination, values before/after interruption, and fixture status | Stop with the edit unsubmitted or with its outcome marked unknown. Do not activate a simulated receipt to fill the gap. |
| Focus moves during a draft | Control that lost focus, destination, whether the draft survived, and accepted values | Return to a labeled field only if reachable. If not, stop and preserve the last known state; do not report a save. |
| No equivalent action exists | Exact attempted action and missing control or path | Mark blocked and hand the gap to the T7 UX/accessibility and consuming editor owners. Do not invent a shortcut or product control. |

Use this record once per fixture and input method; leave observations empty until made:

```text
Fixture / run / input method:
Date / full candidate commit / dirty state:
Browser and version / viewport / zoom:
Device and OS (if physical) / assistive technology and version (if used):
Steps actually performed:
Focus and visible indicator after each switch:
Draft values before and after interruption:
Accepted values and revision:
Exact visible status / exact spoken output and timing (or not run):
Outcome (PASS / FAIL / BLOCKED / NOT RUN):
Defect or follow-up owner:
```

## Planned application behavior and evidence boundary

The HTML parsing unittest checks that the referenced IDs and visible labels still exist in the two local fixtures, and that a renamed control is detected. It does not execute the fixture JavaScript or verify interactions. Expected statuses above describe planned local fixture behavior read from the fixture source. No participant session, screen reader, physical touch, stylus, phone, tablet, Discord Activity, backend authorization, durable save or real reconnection was run here. Those results and the supported client/device matrix remain open for the T7 UX/accessibility, editor and verification owners.
