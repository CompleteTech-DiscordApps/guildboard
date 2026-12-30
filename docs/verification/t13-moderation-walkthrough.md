# Provisional moderation tabletop: interrupted Grant the Pen

This is an offline, fictional exercise for a moderator and a participant, not
an executed product workflow. Use the board guide's [drawing requests](../board-user-guide.md#drawing-requests), [lock and modes](../board-user-guide.md#lock-and-modes), and [save and history](../board-user-guide.md#save-and-history) alongside the [authority and recovery handoff](../architecture.md#writes-moderation-and-recovery). The guide and its mode and request instructions remain provisional. The expected outcomes below are contract-based scenarios, not evidence of controls, actual permissions, or platform behavior.

## Set the scene

Imagine a verified guild with boards A and B, a moderator M and a separate
participant P. Board A is in moderated mode. P can read A and has requested to
draw; M has independently verified current authority to decide requests on A.
Assume no independent write permission for P in any branch below. Board B is a
separate board in the same guild; no grant or other write authority on B has
been established. All identities and content are synthetic. Do not perform the
exercise against a live service or infer an interface or bot command.

M decides whether to grant P temporary writing permission on A. The decision
is interrupted before M receives confirmation. A pending request or an
unconfirmed decision gives P no additional authority. M and P stop and refresh
or rejoin using whatever verified flow a future implementation provides. M
checks the request, target participant, guild, board, current policy and M's
authority; P checks the same board, session, mode, restriction and effective
permission. If trusted state is unavailable or read access is denied, stop;
absence of a result is not proof of denial or acceptance. Do not submit another
decision until authoritative state and permission are known.

## Decision branches

Read each row as an independent hypothetical outcome, except that the expiry,
edit and lockdown sequence below starts from REFRESH-ALLOWED. The outcomes are
expected decisions for this exercise, not observed results.

| Scenario | Expected outcome | What the readers do |
| --- | --- | --- |
| REFRESH-ALLOWED | CONFIRMED GRANT; CURRENT AUTHORITY REQUIRED | M verifies the confirmed grant is for P on A and checks server-time expiry. P verifies current write authority and mode before editing; confirmation alone does not promise future authority. |
| REFRESH-DENIED | NO NEW AUTHORITY; STOP | M verifies the denial and current request state. P does not edit under the request. Any new decision requires current moderator authority and a permitted request. |
| REFRESH-UNKNOWN | UNCONFIRMED; STOP | Neither reader treats pending, missing or inaccessible state as a grant. M waits for authoritative reconciliation before another decision; P does not edit. |
| EXPIRED | NO GRANT AUTHORITY; STOP | When server time reaches expiry, P stops relying on the grant. M checks current policy and a permitted request before any new decision; P checks effective permission before any new edit. |
| LOCKDOWN | ORDINARY WRITES DENIED; STOP | After the committed lockdown fence, P stops ordinary edits even if previously granted. M confirms the authoritative lockdown and does not unlock without explicit authority. |
| PRE-FENCE | ACCEPTED EDIT REMAINS ACCEPTED | A confirmed durable edit ordered before lockdown remains accepted. P verifies its receipt and current board lineage; M verifies the policy ordering before describing the outcome. Neither treats it as permission for a later edit. |
| UNKNOWN-EDIT | OUTCOME UNKNOWN; NO FRESH COPY | P retains the original action identity and preconditions, reconnects to A and awaits authorized reconciliation or a verified retry of that same action if available. M checks current policy and the available authorized outcome without asserting rollback. A denied read cannot settle the outcome. |
| BOARD-B | BOARD A GRANT GIVES NO AUTHORITY | P does not edit B based on A's grant. M and P independently verify B's guild, board, read access, mode and current authority before any action on B. |

## Continue the sequence

After REFRESH-ALLOWED, imagine P makes edit E1, receives confirmation of durable
acceptance and then makes E2, whose acknowledgment is interrupted. A lockdown
is committed after E1; E2's ordering and outcome are unknown. E1 remains
accepted even after the fence. E2 may have committed before the fence, or may
not have committed; the interruption alone decides neither. The lockdown
prevents later ordinary writes. A visible local mark is not a durable receipt.

P must not submit a fresh copy of E2 or claim it saved or rejected while its
outcome is unknown. If current read access permits, reconcile the original
receipt and current lineage through the verified recovery flow; retaining the
original identity and preconditions permits a safe retry only when such a flow
exists. A receipt from an earlier lineage confirms only that earlier commit,
not the current board after a restore. If no authorized recovery is available,
keep the outcome unknown and stop. M must verify the actual scoped policy,
ordering and authorized outcome before advising P, and cannot use a grant to
bypass lockdown. After a confirmed rejection, a new edit requires current
write authority and the current board state; an authorized unlock alone does
not revive a cleared temporary grant.

## Stop and handoff

Stop on missing or stale identity, membership, role evidence, policy, time,
board scope or read access; on an unconfirmed decision or unresolved edit; on
expiry or lockdown for ordinary writes; or if the proposed action depends on an
unverified control. Missing or stale role evidence requires a stop. Under
[ADR 0110 D1](../adr/0110-roles-permissions-onboarding.md#d1-role-mapping-and-capability-union),
mapped roles combine their capabilities by union, subject to current policy,
restrictions and mode; there is no role rank comparison. For example, M holding
both writer and moderator mappings has both sets of capabilities, subject to
those checks. Do not guess whether a foreign or unknown board exists. Escalate
unresolved policy questions to T1/T2, modes to T2/T6, and recovery and UI to
T5/T7. Actual controls, implementation and participant verification remain pending
with the feature owners and the guide verification owner under [the guide handoff](../board-user-guide.md#manual-verification).
Independent review and real Discord, devices and server verification remain
pending. This tabletop proves none of those outcomes.

## Local evidence

The companion check is `python3 -B -m unittest discover -s tests/verification -p test_t13_moderation_walkthrough.py -v`. It checks local link targets and expected decision rows, including in-memory missing and swapped outcomes. The initial test-first run against base revision `7d672001f4b9571b7f8929b8ac9a47975473389f` failed because this document did not yet exist; the final candidate result and full tested revision are recorded in the accompanying job report. These are documentary checks, not execution of moderation, authorization, concurrency, accessibility or recovery.
