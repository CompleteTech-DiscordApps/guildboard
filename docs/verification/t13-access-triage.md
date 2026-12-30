# GB-T13 access triage exercise

**Evidence level: synthetic. Product verification: pending.** This is a worked
troubleshooting exercise for a board participant and an organizer. It applies
the provisional [Recovering access guidance](../board-user-guide.md#permission-recovery)
and [save and history guidance](../board-user-guide.md#save-and-history). The
examples are fictional and not observed product behavior. No specific
UI is promised; use only an available verified flow if one exists.

## How to use the exercise

Read each report aloud, then decide what the participant can safely report, who
can check the next fact, and when to stop retrying. Keep reports limited to the
participant's own account and observations. Do not ask someone to prove access
by opening another person's board, and do not include credentials, private links,
board content, or unnecessary account and tenant identifiers.

### No board visibility

**Participant can report:** “I cannot see the board I expected in the guild I
intended to join. I checked that I am using my intended account. The result is
unavailable.” Give the organizer the minimum context needed to check the
participant's intended destination through an authorized channel. Do not claim
the board is missing, deleted, or foreign.

**Next fact and who can check:** The organizer can confirm the intended account,
guild, and board with the participant. An authorized guild administrator can
check current membership and whether the board is visible to that participant.
A moderator should not be asked to infer guild membership or reveal a board the
participant cannot read.

**Stop retrying:** Stop if the intended scope or current membership is unclear,
if the result remains unavailable, or if the next step would inspect a board
without authorized read access. An unavailable result does not settle whether a
board exists. [guide: permission-recovery](../board-user-guide.md#permission-recovery)

### Can view, cannot draw

**Participant can report:** “I can view this board but cannot draw. The mode or
restriction I observed was [brief description, if safely visible]. I have or
have not submitted a drawing request; its outcome is [known outcome or
unresolved].” Do not treat viewing as write permission or a pending request as
a grant.

**Next fact and who can check:** An authorized moderator can check the current
board mode, restrictions, request state, and any current grant for this
participant. If the participant reports a role or membership change, an
authorized guild administrator checks current membership and the relevant role
mapping; the moderator checks the board-specific decision within their
authority. Each check requires current authorized access.

**Stop retrying:** Stop drawing attempts while write authority is absent or
uncertain. Do not repeat a request or infer permission from a missing result.
Resume only after the responsible role confirms current authority and the
participant's authorized view reflects it. [guide: permission-recovery](../board-user-guide.md#permission-recovery)

### Save unresolved during membership change

**Participant can report:** “I made one edit, its save outcome is unresolved,
and my membership changed around the same time. I have not sent a fresh copy.”
Report only the minimum redacted timing and outcome needed to locate the
participant's own original action; do not send its content or credentials in a
public channel.

**Next fact and who can check:** An authorized guild administrator checks
current membership. If the participant still has authorized read access, an
authorized reader or responsible persistence owner can reconcile the original
action's outcome and current board state through an available verified flow.
The organizer can route the report but cannot infer commit status or restore
access. Loss of read access does not reveal whether the edit committed.

**Stop retrying:** Do not submit a fresh copy while the original action is
unresolved. Stop if current identity, membership, read access, or the original
outcome cannot be confirmed. Wait for authorized reconciliation; a missing
acknowledgment or denied read does not prove rejection. [guide: save-and-history](../board-user-guide.md#save-and-history)

## Synthetic practice cards

These fictional cards rehearse the same escalation rule: report only a
participant's own redacted observation, route the next fact to a role authorized
to check it, and stop when current authority or outcome is unknown.

| Synthetic report | Safe report and next check | Escalation and stop point |
| --- | --- | --- |
| A participant sees no board after switching accounts. | Report the intended account and destination privately; the organizer confirms the intended scope and an authorized guild administrator checks membership and visibility. | If the board is unknown or inaccessible, do not reveal whether an unknown or inaccessible board exists. Stop rather than test access to another board. |
| A participant can view but sees a drawing restriction after a role change. | Report the visible restriction and whether a request is unresolved; an authorized administrator checks current membership and role mapping, then an authorized moderator checks current mode, restrictions and grant. | Stop drawing while authority is uncertain. Do not repeat a request or claim the role change granted writing. |
| A participant's edit is pending while membership changes. | Report that the original action is unresolved without its content; an authorized administrator checks membership, and an authorized reader or persistence owner reconciles the original action only if authorized read access allows. | Do not submit a fresh copy. If read access or the outcome is unavailable, stop and leave it unresolved. |

## Facilitator close

Ask the participant to state what they know, what remains unknown, and which
role can check the next fact. Ask the organizer to identify the stop point
without promising an interface or access outcome. Unknown or inaccessible state
must remain unknown; foreign board visibility must not be disclosed; unresolved
writes must not be duplicated. This exercise checks the consistency of the
written escalation guidance only. It is not observed product behavior and does
not verify a Discord client, service, device, or live account.
