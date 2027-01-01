# Rehearsal: note validation behind a mobile keyboard

**Stable ID:** `GB-T13.02.02.V1` (#435)  
**Evidence level:** paper rehearsal and local documentary checks only. No running Guildboard, Discord Activity, mobile device, or assistive technology was exercised.

Use this rehearsal when a note field's validation message or its confirmation control is outside the usable view while a mobile keyboard is present. The touch and keyboard columns describe equivalent intent. They deliberately leave the platform-specific way to reach, move, or dismiss the keyboard to the participant and the supported client.

Read this with the [board guide's note editing and save status](../board-user-guide.md#save-and-history) and the [T7 mobile input worksheet](t7-mobile-input.md). Those documents and this rehearsal describe expected handling; they do not establish that the product ships these controls or behaviors.

## Rehearsal setup

Use a synthetic note and a non-production board when an approved environment becomes available. Record the client, device and OS build, Activity build, input method, assistive technology, orientation, visible viewport, and the exact state before and after each case. Keep touch and keyboard observations separate. Do not enter real board content or credentials in evidence.

Begin with a local note draft that has not been submitted. Enter a value that triggers a field validation message. Preserve the entered note while moving the viewport or changing available space. Bring the field and its associated error into the same visible area before correcting it. If that cannot be done, stop the edit and retain the draft; do not describe the blocked task as a successful correction.

To make more space, use any available, non-destructive layout or viewport adjustment that the participant can identify in the tested client. Record what was actually used. Do not prescribe a gesture, key, browser feature, or product control that has not been confirmed for that client. If the error and field remain separated or hidden, mark the case blocked and keep the draft intact.

Canceling the edit must leave the unsubmitted draft recoverable or explicitly ask before discarding it. A cancellation is not a save. Check save status separately: only a matching durable confirmation for the active board and lineage supports a saved result. Pending, interrupted, unavailable, or ambiguous confirmation stays unresolved; do not retry as a new edit or infer success from the text still appearing on screen. If confirmation is unavailable, stop and report the save as unconfirmed.

## Cases and expected outcomes

Expected outcomes below are independently encoded in the companion test. They are rehearsal criteria, not observations of an implementation.

| Case | Touch example | Keyboard example | Expected outcome |
| --- | --- | --- | --- |
| Validation obscured | Focus the invalid note field using the available touch interaction; adjust available space until its message and field are visible together. | Move focus to the same field using available keyboard navigation; adjust available space until its message and field are visible together. | The draft remains unchanged until a deliberate correction. The field and its error can be reviewed together before correction; otherwise the task is blocked. |
| Rotation during composition | While composing, change orientation using the device's supported method and inspect focus, draft, field and error. | While composing, change orientation using the tested environment's supported method and inspect focus, draft, field and error. | Preserve the local draft. Re-establish a visible field/error relationship; if focus or content cannot be recovered, stop and mark blocked. |
| Focus disappears | After a layout change, inspect where focus went and whether the note field remains reachable. | After a layout change, inspect the active focus target and navigate back only if the field remains available. | Do not type into an unknown target or silently lose the draft. A missing or unidentifiable focus target is blocked until focus and field can be verified. |
| Permission changes | If access changes during composition, observe the current view and whether the draft remains available locally. | If access changes during composition, observe the current view and whether the draft remains available locally. | Withdraw protected board content when read access is lost. Do not submit or announce a successful save; keep only locally retained draft data permitted by the current UI contract, otherwise mark the task blocked. |
| Save is unconfirmed | Submit only when the field and confirmation control are available, then inspect save status without assuming the visible note proves persistence. | Submit only when the field and confirmation control are available, then inspect save status without assuming the visible note proves persistence. | A matching durable confirmation may be reported as saved. A pending, missing, or ambiguous result remains unconfirmed and the case is blocked; do not claim recovery. |
| Cancel safely | Use the available cancellation path and check the draft and save status independently. | Use the available keyboard-operable cancellation path and check the draft and save status independently. | Cancellation does not imply save. Preserve or explicitly confirm discard of the local draft; report durable save only from independent confirmation. |

## Outcome record

For each case and input method, record: `not run`, `blocked`, or `completed`; the observed draft before and after; whether the field and error were visible together; focus target and any spoken feedback; available-space change; cancellation result; save status evidence; and candidate revision. A completed rehearsal means the expected sequence was observed in that named environment. It does not imply product acceptance, platform support, or successful recovery outside that run.

Keep physical Discord iOS and Android runs pending until approved devices, supported client/build information, the registered Activity and qualified observation are available. Keep real screen-reader speech, browser behavior, Discord safe-area and keyboard interaction, persistence, and shipped behavior pending until directly verified by their owners. Local text checks only validate this guide's links and modeled outcomes.
