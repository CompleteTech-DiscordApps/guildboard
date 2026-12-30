# Provisional two-editor drawing conflict walkthrough

This is a synthetic participant walkthrough linked to the board guide's
[join-and-draw](../board-user-guide.md#join-and-draw) and
[save-and-history](../board-user-guide.md#save-and-history) claims. Those
claims are unresolved and planned, respectively. The examples illustrate the
durable-acceptance and stale-object conflict semantics described in the
proposed [canvas ADR](../adr/0201-canvas-schema-adapter-undo.md); they do not
establish a working UI, automatic merge, or deployed behavior.

## Shared setup

Imagine two authorized editors, A and B, reading the same board and the same
accepted object `shape-7` at element revision 12 and board revision 40. The
object IDs, revisions, edits and observations are synthetic. Both editors
select `shape-7`. A changes its width; B changes its position. Each edit is a
separate intent based on element revision 12. Do not treat a local mark or a
missing acknowledgment as accepted content. The current accepted board view
and a matching durable receipt are distinct evidence: a receipt may confirm an
edit before its event is visible in the accepted view.

## Peer edit arrives before acceptance

| Step | Input | Observation | Recovery |
| --- | --- | --- | --- |
| 1. A submits | A submits the width change for `shape-7`, expecting element revision 12. | The service accepts it as board revision 41; its durable receipt is confirmed. | A waits for the accepted event to appear in its current board projection before making a dependent edit. |
| 2. B submits stale intent | Before B's edit is accepted, B submits the position change, also expecting element revision 12. | The service returns a confirmed conflict. B's local position change is not accepted; the current accepted object is A's width change at element revision 13. | B reads the current accepted object and conflict result. B may deliberately reapply the position change to that current object using a new intent and current revision, after confirming the edit is still wanted and write authority remains current. |

The conflict is a definite response about B's operation. It is not the same as
an unconfirmed save: B must not present the rejected local projection as
accepted, but can inspect the current accepted version before deciding whether
to compose a new edit.

## Peer edit arrives after acceptance

| Step | Input | Observation | Recovery |
| --- | --- | --- | --- |
| 1. B submits | B's position change based on revision 12 is accepted at board revision 41 with element revision 13. | B has a matching durable receipt. | B waits until the accepted event is applied to the displayed board before submitting dependent work. |
| 2. A submits stale intent | A's width change, also based on revision 12, reaches the service after B's acceptance. | A receives a confirmed conflict. The accepted object remains B's position change; A's width change did not replace it. | A inspects the current accepted object and the conflict outcome. If still appropriate, A can create a fresh intent based on the current element revision; it must not assume an automatic merge preserved both changes. |

Arrival order does not change the rule: the first accepted same-object intent
advances that object's revision, and the later stale intent conflicts. The
scenario does not claim any particular latency or UI affordance.

## Peer deletes the selected object

| Step | Input | Observation | Recovery |
| --- | --- | --- | --- |
| 1. B deletes | B submits a deletion of selected `shape-7` based on revision 12 and receives a confirmed durable acceptance. | The accepted board contains a tombstone for `shape-7`. A's stale selected-object edit has not been accepted. | A refreshes/reconciles the current accepted board and verifies the object is deleted before doing anything else. |
| 2. A submits stale selection edit | A submits the pending edit for `shape-7` with expected revision 12. | A receives a confirmed conflict or a safe definite rejection for the deleted object; the tombstone remains and the old ID is not revived. | A does not undo or restore the old selection. If A intends similar content, A starts a deliberate new object with a new ID only after checking current board state, permission and the applicable recovery flow. |

An interrupted save is different. If A sends an edit but receives no definitive
receipt or rejection, its outcome is unknown even if the canvas looks changed
or unchanged. A keeps the original action identity and waits for authorized
reconciliation; A does not submit a fresh copy. A receipt for an earlier
lineage does not prove that content is present on a restored current board.

## What to inspect and what remains open

For a confirmed conflict, inspect the definite operation outcome and the
current accepted object or tombstone on the active board lineage. For an
unknown outcome, inspect the same action's authorized receipt/reconciliation
result and current accepted content before retrying or discarding. A denial or
missing read result cannot settle an unknown outcome. Keep the deleted ID
deleted; do not use undo, redo, checkpoint restore, or an earlier receipt as an
implicit way to resurrect it. Any restore is separately authorized and starts
a new lineage; verify the active lineage and content first.

The guides do not specify controls, status labels, selection behavior during a
remote update, timing, or exact recovery screens. No UI behavior was observed
here. A future manual verification must record the candidate and client
versions, steps, selected object, accepted content and revision/lineage before
and after each operation, exact receipt or rejection, focus and status
announcements, and the visible result after reconnect or restore. Keyboard,
screen-reader, touch, Discord client, server and GoDaddy observations remain
open with the feature owners and the GB-T13.02.02.V1 guide verification owner.

## Local evidence

Run `python3 -I -B -m unittest discover -s tests/verification -p 'test_t13_drawing_conflicts.py' -v` from the repository root. The focused test checks both linked guide claims and verifies that each branch retains an input, observation and recovery step. It checks local documentation structure only; no product, concurrency, client, Discord or server behavior is proven.
