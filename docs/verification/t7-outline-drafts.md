# Outline prototype: two drafts manual accessibility exercise

This is a **pending human exercise** for [GB-T7.04.02 (#255)](https://github.com/CompleteTech-DiscordApps/guildboard/issues/255), using the separate [outline prototype](../research/t7-outline-prototype.html), not the single-note shell. Its local JavaScript is the source of the expectations below. It simulates receipts and stores state only in the page; it does not establish server behavior, Discord behavior, screen reader compatibility or accessibility acceptance.

## Setup

Record the full `git rev-parse HEAD`, dirty state or artifact hash, date, tester, OS, browser version, viewport and zoom, input device, and screen reader version and mode. Open the linked HTML file locally with JavaScript enabled in a **fresh tab without a query or fragment** for each branch and each input method. Start after focus enters the page. Use only the synthetic values below. If a step cannot be performed, record it as blocked with the reason. Never infer speech from visual text: record exact announcements, timing, interruption or absence.

For the keyboard run use Tab / Shift+Tab and Enter or Space on buttons. Repeat each branch with a screen reader, using its browse and interaction modes as needed. Check visible focus, the announced control name, role and availability, the editable/read-only state of fields, and the polite status feedback at each transition. The expected status strings below are page text, not guaranteed speech. Record unexpected focus moves or missing, repeated or misleading feedback.

## Common steps, fresh start for each branch

1. The initial selected object is **Kickoff note**: its list detail is `Text: Agree on the board goal. Position 40, 80. ID note-a.`; **Next step** reads `Text: Write the first action. Position 280, 160. ID note-b.` The editor heading is **Edit Kickoff note**. Tab to **Object text**, replace it with `Kickoff revised`; set **Horizontal position** to `50` and **Vertical position** to `90`. Check status **Local draft changed; not queued or accepted.** The list still shows the original accepted details.
2. Activate **Queue local change**. Check **Change pending; no accepted receipt.** Kickoff's three fields become read-only; the queue button remains enabled. The list still shows both original details. Check that attempted field editing does not alter the queued draft.
3. Navigate back to the **Next step** object button and activate it. The editor heading becomes **Edit Next step**, and focus moves to **Object text**. Check the selected/current indication and its announcement. Replace text with `Next revised`, horizontal position with `300`, vertical position with `170`. These fields remain editable even while Kickoff is pending. Check the local draft status and that both list details still show original accepted values.
4. Activate **Queue local change** for Next step. Check **Resolve the other pending object before queuing this change.** Its draft remains editable, with all three entered values; Kickoff remains pending. No list detail changes. Focus should remain on the queue control; record the actual result. Continue with exactly one branch below.

## Branch A: acceptance

From the common steps, Tab to **Simulate accepted receipt** and activate it with the keyboard. It becomes disabled when the pending change clears, so focus moves to the **Fixture state controls** heading. Check visible focus and screen reader feedback there, and the status **Local fixture accepted revision 1; no network durability was tested.** The Kickoff list detail now reads `Text: Kickoff revised Position 50, 90. ID note-a.`; Next step's list detail remains its original accepted text and position. Next step remains selected and its `Next revised`, `300`, `170` draft remains editable and unqueued.

Select **Kickoff note** again: focus moves to Object text and the accepted values `Kickoff revised`, `50`, `90` appear as editable fields. Select **Next step** again and confirm its separate draft is still `Next revised`, `300`, `170`. Do not queue it for this exercise.

## Branch B: rejection

Start again in a fresh tab and repeat all common steps. Tab to **Simulate rejection** and activate it with the keyboard. It becomes disabled when the pending change clears, so focus moves to the **Fixture state controls** heading. Check visible focus, screen reader feedback and **Change rejected; local draft preserved.** Both list details still show the original accepted values. Next step remains selected with its `Next revised`, `300`, `170` draft editable and unqueued.

Select **Kickoff note**: focus moves to Object text; its rejected `Kickoff revised`, `50`, `90` draft is preserved and now editable, although its list detail still shows the original accepted values. Select **Next step** again and confirm its separate draft is still `Next revised`, `300`, `170` and editable. Do not queue either draft for this exercise.

## Single-pointer alternative

Repeat both branches from fresh tabs using one pointer to select each object and field and activate each button; use an on-screen keyboard if needed to enter the same values. No dragging is required. Compare the same editable states, list details and status text. Record actual focus movement; pointer activation need not display a focus indicator. In particular, record whether the receipt or rejection button had focus before it became disabled and where focus went. Keyboard and screen reader results need their own runs.

## Control and destination reference

These IDs identify native static elements in the outline fixture. The two named object buttons are created inside `object-list` by the fixture at runtime; selecting either focuses `object-text`. The result buttons focus `lab-heading` when they are focused and become disabled after a result. `status` is the polite status region; `error` is the alert region. Check for unexpected error feedback as well as the specified status.

| ID | Native element | Visible label or purpose |
| --- | --- | --- |
| `object-list` | `ol` | Runtime object buttons |
| `object-text` | `textarea` | Object text |
| `object-x` | `input` | Horizontal position |
| `object-y` | `input` | Vertical position |
| `queue` | `button` | Queue local change |
| `accept` | `button` | Simulate accepted receipt |
| `reject` | `button` | Simulate rejection |
| `status` | `p` | Polite status |
| `error` | `p` | Alert |
| `lab-heading` | `h2` | Fixture state controls |

## Observation form

Copy once per branch, input method and environment. Leave observations empty until performed; record a defect and owner for any mismatch.

```text
Branch / input method:
Date / tester:
Revision and dirty state or artifact hash:
OS / device / browser and versions:
Viewport and zoom:
Screen reader / version / mode (or none):
Steps actually performed:
Observed field states and list details:
Observed focus and visible indicator:
Exact announcements / timing / missing feedback:
Outcome (PASS / FAIL / BLOCKED / NOT RUN):
Defect link / owner / reproduction:
```

Human keyboard, screen reader and single-pointer observations, independent UX review, and real Discord client and device checks remain open for the appropriate testers and maintainers. This static reference test cannot prove usability or announcements.
