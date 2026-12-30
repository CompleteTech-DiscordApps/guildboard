# Outline prototype: permission loss and reconnect exercise

This is a **pending human exercise** for [GB-T7.04.02 (#255)](https://github.com/CompleteTech-DiscordApps/guildboard/issues/255), using the [local outline prototype](../research/t7-outline-prototype.html). The page simulates permission, reconnect and receipt state in memory. Its “writer verification” control is a fixture action, not server authority; simulated acceptance is not a durable save. This exercise records no human outcomes and does not establish Discord, server, browser assistive technology or accessibility acceptance.

## Setup and recording

Use synthetic content only. For each branch, open the HTML file in a fresh tab with JavaScript enabled and no query or fragment. Record the full `git rev-parse HEAD`, dirty state or artifact hash, date, tester, OS, browser and version, viewport and zoom, input device, and screen reader and mode if used. Perform the exercise with keyboard navigation and repeat it with a screen reader. A separate pointer run may use an on-screen keyboard. Do not infer speech from visible text: capture the exact words actually spoken, when they were spoken, interruptions, and absent announcements. Record focus and its visible indicator after each action. If a step cannot be completed, mark it BLOCKED and give the reason.

## Common steps

Start each branch from a fresh page. The initial accepted object **Kickoff note** reads `Agree on the board goal.` at position `40, 80`; **Next step** reads `Write the first action.` at `280, 160`. The editor starts on Kickoff note.

1. Tab to **Object text**, enter `Kickoff revised`, set **Horizontal position** to `50` and **Vertical position** to `90`. Expect status `Local draft changed; not queued or accepted.` The accepted list detail must still show the original Kickoff values.
2. Activate **Queue local change**. Expect `Change pending; no accepted receipt.` Kickoff’s fields become read-only while the queued change is unresolved. Its list detail remains unchanged.
3. Select the runtime **Next step** object button. Focus should move to **Object text**. Enter `Next revised`, `300`, and `170` in the text, horizontal and vertical fields. Expect the local-draft status; both accepted list details remain unchanged. This is a separate retained, unqueued draft while Kickoff is pending.
4. With focus on **Horizontal position** or another editor field, activate **Disconnect**. Expect the permission explanation `Disconnected; editing unavailable.` and status `Disconnected; change outcome remains unconfirmed.` Check focus, announcement and visible focus. The editor fields become read-only and **Queue local change** is disabled. Kickoff remains pending and neither object’s accepted list detail changes. Confirm Next step’s three draft values remain visible.
5. Activate **Reconnect**. Expect permission explanation `Editing unavailable; writer verification required.` and status `Connected; awaiting writer verification and reconciliation.` Editing remains unavailable, the pending outcome remains unconfirmed, accepted content is unchanged, and the Next step draft remains intact. Record focus and actual spoken feedback.
6. Activate **Verify writer**. Expect `Writer verified in fixture; pending outcome is still unconfirmed.` This only enables the fixture’s simulated writer state; it does not establish server authorization or settle the pending change. Confirm the queued Kickoff values remain read-only pending resolution and Next step’s separate draft remains editable. Continue with one branch below.

## Branch A: simulated acceptance

From the common steps, focus and activate **Simulate accepted receipt**. It becomes disabled and the fixture moves focus to **Fixture state controls**. Record actual focus, visible indicator and spoken feedback; expect status `Local fixture accepted revision 1; no network durability was tested.` Kickoff’s accepted list detail now shows `Kickoff revised` at `50, 90`. Next step’s accepted detail remains original. Select Next step and confirm `Next revised`, `300`, `170` is still an editable, unqueued draft. Record acceptance only as a local fixture result.

## Branch B: simulated rejection

Start again in a fresh tab and repeat the common steps. Focus and activate **Simulate rejection**. It becomes disabled and the fixture moves focus to **Fixture state controls**. Record actual focus, visible indicator and spoken feedback; expect status `Change rejected; local draft preserved.` Both accepted list details remain original. Select Kickoff and confirm its rejected `Kickoff revised`, `50`, `90` values remain as an editable draft. Select Next step and confirm its separate `Next revised`, `300`, `170` draft remains editable. Neither draft is accepted or queued by this branch.

## What to record

Copy this form for each branch, input method and environment. Fill it only with observed results. For spoken feedback, record the literal utterance and timing; use `none heard` when no speech occurred.

```text
Branch / input method:
Date / tester:
Full revision and dirty state or artifact hash:
OS / device / browser and versions:
Viewport and zoom:
Screen reader / version / mode (or none):
Steps completed / blocked and reasons:
Permission text and editor enabled/read-only state:
Accepted list values and retained draft values:
Focus target and visible focus after each transition:
Exact spoken feedback / timing / interruption / none heard:
Outcome (PASS / FAIL / BLOCKED / NOT RUN):
Defect link / owner / reproduction:
```

All human outcomes are **pending**. Independent UX review, actual screen-reader observations, supported Discord clients and devices, and any server-authority or durable-storage evidence remain open for their owners. This static reference test checks only the local prototype markup and named focus/status destinations.

## Prototype references

The static references and their expected names are checked against the current prototype by `tests/research/test_t7_outline_permission_recovery.py`. Runtime object buttons are created in `object-list`; selecting one focuses `object-text`. The `permission` paragraph is the focus destination when editing becomes unavailable. The polite `status` region reports transitions and `error` is the alert destination. After a focused acceptance or rejection button becomes disabled, the fixture focuses `lab-heading`.

| ID | Element | Expected label or purpose |
| --- | --- | --- |
| `object-list` | `ol` | Runtime object buttons |
| `object-text` | `textarea` | Object text |
| `object-x` | `input` | Horizontal position |
| `object-y` | `input` | Vertical position |
| `queue` | `button` | Queue local change |
| `permission` | `p` | Editing availability explanation |
| `disconnect` | `button` | Disconnect |
| `reconnect` | `button` | Reconnect |
| `verify` | `button` | Verify writer |
| `accept` | `button` | Simulate accepted receipt |
| `reject` | `button` | Simulate rejection |
| `status` | `p` | Polite live feedback |
| `error` | `p` | Alert feedback |
| `lab-heading` | `h2` | Fixture state controls |
