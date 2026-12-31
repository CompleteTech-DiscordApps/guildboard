# Grant the Pen expiry rehearsal: unfinished edit

**Stable ID:** none recorded for this worksheet. **Evidence level:** offline
synthetic paper rehearsal. This document supplies prompts for a future human
exercise; it records no product, participant, moderator, keyboard, browser,
server, Discord, or device observations.

Use the board guide's [drawing requests](../board-user-guide.md#drawing-requests),
[save and history](../board-user-guide.md#save-and-history), and
[permission recovery](../board-user-guide.md#permission-recovery) guidance.
The applicable policy references are [ADR 0110, temporary grants and
requests](../adr/0110-roles-permissions-onboarding.md#d5-temporary-grants-and-request-to-draw),
[ADR 0202, moderated-mode edit authority](../adr/0202-modes-and-presentation.md#matrix-a-content-write-permission-across-modes-roles-grants-lockdowns-and-presentation),
the [T0 server-authority contract](../specifications/GB-T0-S1-system-contract.md#3-identity-and-authorization-invariant),
and [T5 durable acceptance and receipts](../specifications/GB-T5-S1-persistence-recovery-contract.md#3-durable-acceptance-and-uncertain-outcomes).
These sources describe intended contracts and planned guidance, not an
implemented workflow.

## Shared setup and guardrails

Use synthetic names and board IDs. The participant has read access to a board
in moderated mode and has a confirmed, board-scoped temporary Grant the Pen.
The facilitator controls the synthetic server clock, grant state, operation
receipt, and whether a submission commits. No grant duration or countdown
format is assumed. The participant starts an edit before the grant deadline;
the edit is unfinished when one of the three timing branches begins.

Keep these facts distinct:

- A displayed countdown is feedback from the client. Reaching zero, showing
  time remaining, or looking stale does not establish current permission.
- The server evaluates effective write authority and expiry at the operation's
  authorization/commit fence. A client view or local clock cannot extend a
  grant. A previously confirmed commit stays accepted in its original lineage
  even after the grant expires; that receipt does not authorize another edit.
- A missing acknowledgment or interrupted request leaves the submission
  outcome unknown. Neither a countdown nor expiry alone settles whether the
  operation committed. Follow the guide's save-and-history reconciliation
  guidance before retrying.
- Lockdown, a mode change, revocation, policy-generation change, or other
  restriction can remove write authority before the displayed countdown ends.
  Expiry is not the only reason an edit may be refused.

Record what each role can actually observe, exact wording and timing of any
feedback, the grant/board identity if exposed, current mode, focus destination,
and whether a durable result is confirmed. Do not infer hidden state from a
missing queue row, countdown, or absent acknowledgment.

## Timing branches and role observations

Treat each row as its own synthetic branch. The moderator and participant
columns are separate observation records, not a shared transcript.

| Timing case | Moderator observation | Participant observation | Rehearsal interpretation |
| --- | --- | --- | --- |
| **Expiry before submission.** The edit is still local and has not been submitted when server time reaches the grant deadline. | Check the current board, mode, restrictions, and grant state through an authorized view. Record whether the grant is expired and whether a request is still pending. Do not infer that the unfinished edit was saved or that expiry itself created a new request. | Record the visible countdown at expiry and the unfinished edit state. On submission, observe the actual response. A refusal means no new accepted edit; do not treat the local display as authority or assume the draft can be recovered. If the result is unclear, stop and reconcile through authorized state. | The edit needs current write authority at its server-side fence. Do not promise retention or recovery of the unfinished local draft. |
| **A previously acknowledged change.** One earlier change was durably acknowledged before the grant expired; a separate edit remains unfinished. | Confirm only the earlier operation's accepted receipt/revision in the authorized board history. Verify current effective permission separately. Expiry ends further grant-based writes but does not erase the acknowledged operation. | Distinguish the earlier confirmed change from the separate unfinished edit. Record the earlier confirmation as accepted and the later edit as unsubmitted. Do not use the old acknowledgment or a still-visible countdown to infer permission for another submission. | A durable receipt settles the acknowledged operation only. It is not a grant renewal, and it does not settle or save a different edit. |
| **Uncertain submission crossing the deadline.** The participant submits while expiry is near; the response is interrupted or missing and the operation may have crossed the deadline. | Inspect authorized current grant, board policy/mode, and operation status or receipt if available. Do not decide from wall-clock display or the missing participant feedback. Report whether a receipt confirms acceptance, a definitive denial is recorded, or the result remains unknown. | Keep the original operation identity and preconditions. Treat a timeout, disconnect, or missing acknowledgment as unknown, not as success or failure. Reconnect/reconcile using the supported flow before retrying; do not submit a fresh copy to guess the outcome. | Authorization and durable acceptance are ordered at server fences. Only authoritative outcome evidence settles the submission. If it stays uncertain, stop rather than manufacture a result. |

## Before requesting another grant

The participant should first refresh or rejoin through the supported flow and
verify the intended guild and board, current mode, restrictions, request
status, and effective permission. For an uncertain submission, reconcile the original operation's
status or receipt and current board revision/lineage before considering any
new edit. An old receipt can confirm only its original operation and lineage.
If the participant still needs to edit and a request is allowed, use the
normal request-to-draw flow. An authorized moderator checks the current request,
recipient, board and policy before deciding. A new grant is effective only
after its confirmation; a request or unconfirmed decision adds no authority.
Do not request a replacement merely because the countdown display reached zero,
and do not assume the previous draft will return after refresh or rejoin.

## Keyboard route by task

Use the keyboard to move through the currently exposed board navigation and
status information, reach the participant's drawing-request task when editing
is unavailable, and reach the moderator's authorized request review task.
Record the actual focus target before and after each action, how the task is
activated, and where focus goes after a refusal, expiry, refresh, or row change.
Then use the supported refresh/rejoin task and inspect the confirmed current
state before requesting another grant or retrying an uncertain operation.

The sources do not establish shortcut keys, exact tab order, control labels,
focus restoration, countdown announcement behavior, or which non-canvas
controls exist in a running product. Record unavailable or undiscoverable
controls as unresolved; do not invent a button, menu, dialog, or recovery
affordance. Actual keyboard, screen-reader, and supported-client behavior
remains unverified.

## Limits and handoff

This worksheet checks only that a synthetic paper scenario distinguishes
timing, role observations, authority, durable acknowledgment, and uncertainty.
It is **NOT RUN** against a product: no actual runtime or client behavior is
proven here. Actual runtime behavior is not proven by this worksheet. It does
not prove grant expiry enforcement, transaction ordering, draft
preservation, request controls, keyboard accessibility, or platform behavior.
The implementation, UX/accessibility, moderation, and verification owners must
run the scenarios against an exact integrated build and record environment,
raw observations, defects, and outstanding checks. No Discord or real-device
verification is claimed.
