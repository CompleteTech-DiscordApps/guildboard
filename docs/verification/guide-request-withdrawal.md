# Drawing request withdrawal rehearsal

Stable ID: `GB-T7.02.02.V1`. Evidence level: offline synthetic rehearsal
worksheet. The steps below describe planned behavior from the
[board user guide](../board-user-guide.md#drawing-requests) and the
[T7 request queue walkthrough](t7-request-queue-walkthrough.md). They do not
describe a running interface. No actual participant, moderator, keyboard,
screen reader, server, Discord client, or device execution is claimed.

## Purpose and guardrails

Rehearse the point where a participant withdraws a pending drawing request
while a moderator decision may be in progress. Keep four facts separate:

1. **Queue disappearance** means the moderator no longer sees a pending row.
   By itself it does not tell the participant whether withdrawal committed,
   a moderator decision won, access changed, or the outcome is unresolved.
2. **Confirmed withdrawal** means the participant's own request status or
   authoritative response confirms withdrawal. The request walkthrough's
   planned withdrawal case has no edit capability and no grant.
3. **An effective grant** means an approval was confirmed and its scoped,
   temporary writing permission is currently effective. A later attempt to
   withdraw that already-resolved request cannot be treated as revoking the
   grant. Check current effective permission and expiry; an authorized
   moderator handles any applicable revocation.
4. **Interruption with no definitive result** is unresolved. Do not announce
   withdrawal, approval, or saved/effective permission from a timeout, missing
   row, or missing acknowledgment. Reconnect and inspect authorized request
   status and effective permission before another action. Keep the original
   action identity for a permitted retry; do not silently create a new action
   to settle the old one.

Use synthetic identities and board names only. Do not invent a button, menu,
shortcut, confirmation dialog, timing rule, grant duration, or status label.
Use the planned **Request to draw** and **Withdraw request** names only when
the rehearsal needs to identify the action described in the accepted
interface plan; record what an actual build exposes separately.

## Worked synthetic example

Participants: Rowan is a board reader without edit permission. Mira is an
authorized moderator. Sol is a second authorized moderator observing the same
queue. Board: `Studio` (`board-studio`), in `moderated` mode. The facilitator
controls synthetic state and time. Start with request `req-studio-51` pending;
there is no active grant.

1. Rowan starts the planned withdrawal of `req-studio-51` while Mira has that
   request in view. Sol observes the queue. Record the action's visible state,
   Rowan's focus, the request identity, and the exact announcement or silence.
2. If the row disappears for Mira or Sol, record **queue disappearance only**.
   Do not infer that Rowan's withdrawal was confirmed or that a grant was
   denied. Check Rowan's authorized request status and effective permission.
3. For the **withdrawal confirmed** branch, supply a definitive synthetic
   confirmation for `req-studio-51`. Rowan has no edit capability or grant;
   the moderators no longer see it as pending. Record the confirmed outcome
   separately from queue disappearance.
4. For the **approval already effective** branch, instead let Mira's approval
   commit and confirm the scoped grant before Rowan's withdrawal takes effect.
   The grant is now effective until the server-provided expiry. A stale
   withdrawal cannot claim to have removed it. Record the conflict/stale
   result if supplied, then verify current permission. Only an authorized
   moderator can separately revoke a grant under policy.
5. For the **interrupted outcome** branch, drop the response after Rowan's
   withdrawal may have committed. Treat the outcome as unknown. A missing
   queue row is not confirmation; do not show an effective grant or a
   withdrawn result. Reconnect and inspect authorized state. If the state
   remains indeterminate, record it as unresolved and do not invent a retry
   affordance.
6. Start a fresh request `req-studio-52` after resolving the first branch.
   Verify that its identity differs from `req-studio-51`. Old feedback about
   `req-studio-51` cannot establish status or authority for `req-studio-52`.
   Rowan starts without a new grant unless the fresh request is separately
   approved and confirmed.

These are separate synthetic branches, not a single product transcript. Do
not combine mutually exclusive outcomes in one observation record.

## Keyboard and spoken feedback checks

For each role and branch, observe the available planned keyboard path to the
request and moderation actions. Record the actual focus target before and
after the row changes, whether the action can be reached and activated, and
whether focus stays in the same authorized view. The sources do not specify
shortcut keys; do not supply any. If the focused row disappears, record the
actual surviving destination rather than assuming focus recovery succeeded.

For spoken feedback, record the exact screen-reader announcement, its timing,
whether it was interrupted or repeated, and whether it distinguishes pending,
confirmed withdrawal, confirmed effective permission, and unresolved outcome.
Check that a moderator queue update does not expose another board's request or
unnecessary requester details. Absence from the queue must not be announced as
a confirmed participant withdrawal. These are observation prompts, not claims
that a screen reader or live region currently exists in a product.

## Blank observation sheet

Use a separate copy for each role, branch, and input mode.

```text
Timeline branch and role:
Observer and date:
Exact source revision / build:
Environment, browser, OS, device, viewport and zoom:
Keyboard-only / screen reader and version:
Board ID and request ID:
Starting request status and effective permission:
Action attempted and action identity:
Expected visible feedback (planned):
Observed visible feedback:
Expected focus destination (planned) / actual focused element:
Expected spoken feedback (planned) / actual speech, timing, interruption:
Queue presence observed by participant / moderator(s):
Confirmed withdrawal evidence, if any:
Confirmed grant and expiry evidence, if any:
Interruption or unresolved evidence:
Fresh request ID and check that it differs from the old ID:
Outcome: NOT RUN / PASS / FAIL / BLOCKED
Defect, blocked reason, and owner:
```

## Limits and pending checks

This worksheet and its source checks establish only synthetic consistency.
Actual participant and moderator execution, keyboard operation, screen-reader
speech, focus behavior, request/decision races, authorization, grant expiry,
and Discord client behavior remain **NOT RUN**. The T7 UX/accessibility and
consuming moderation and Activity owners must record observations against an
exact integrated revision and environment. Approval and product acceptance are
not claimed.
