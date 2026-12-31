# Where did my accepted edit go?

**Provisional tabletop for participants and moderators.** This synthetic
exercise supplements [save status and history](../board-user-guide.md#save-and-history)
under GB-T13.02.02.T1 (#434). Independent verification under GB-T13.02.02.V1
(#435) remains blocked. The cards supply facts for discussion. They promise
no history controls, retention period, restore privileges or client support.

## Play one card at a time

In the fictional guild, two boards called *Practice* have different records,
A and B. On A, a participant added an item at revision 12. They received a
durable acceptance receipt. Later they say, “I can't find the item.” Start
again from this point for each card, changing only the supplied facts.
For **Unconfirmed**, substitute a local preview and a lost response for the
receipt.

**Participant.** Cover the decision column. Say what you know about the
original edit, what you can verify now and what you still need to know.
Describe the discrepancy without guessing who caused it. Stop editing while
you check. Do not resend, redraw, undo or restore to test a theory.

**Moderator.** Check your own current authority and what the participant
may receive. Use only permitted evidence. Never request a wider grant,
inspect hidden boards or disclose protected history to settle the question.
If access is denied, stale or uncertain, stop the comparison. Follow
[permission recovery](../board-user-guide.md#permission-recovery) without
confirming whether a board, edit or receipt exists. An earlier confirmation
doesn't grant continuing access. Read access alone permits no edits.

### Compare the evidence

1. **Then.** A matched receipt confirms durable acceptance of that operation
   at revision 12 in its original lineage, the sequence of changes to that
   version of A. The service must match the guild, board, lineage, actor,
   operation and original intent. A draft, timeout or someone's recollection
   cannot settle acceptance. A missing result with uncertain coverage leaves
   the outcome unknown. See [T0 save semantics](../specifications/GB-T0-S1-system-contract.md#5-ordering-conflict-idempotency-and-save-semantics).
2. **Now.** Verify the intended guild and board record independently of the
   [display name](t13-board-disambiguation.md). A complete read means a
   currently authorized, validated view of the active lineage through the
   stated revision, including the snapshot and required ordered changes on
   rejoin. Each complete read here shows the item absent. A cache, a partial
   transfer or a spot on the canvas cannot establish that. Even a complete
   read cannot tell you whether a particular earlier operation committed.
3. **Between.** Look for authorized evidence connecting the two observations.
   A complete current read can coexist with incomplete history. A gap in the
   visible record proves neither deletion nor loss. Earlier events may be
   unavailable individually after [compaction](../adr/0300-database-storage-and-recovery.md#d4-snapshots-checkpoints-and-compaction).
   Don't assume why a particular entry is missing.

## Synthetic cards and answer key

“Matched” refers to the original receipt already received. “Lineage” asks
whether the current version of A belongs to the same sequence as revision
12. A reader may have a complete view without evidence to make that
comparison. “Unknown” means there is no usable evidence for that question.
Never fill in a blank from another card. The final column gives the next
response.

| Case | Original receipt | Current read | Board | Lineage | Later evidence | Decision |
| --- | --- | --- | --- | --- | --- | --- |
| Removed | matched | complete | A | original | authorized deletion | Deletion explains absence |
| Gap | matched | complete | A | original | incomplete | Cause unknown |
| Namesake | matched | complete | B | unknown | unknown | Check destination |
| Restored | matched | complete | A | new | earlier checkpoint | Separate histories |
| Discrepancy | matched | complete | A | original | unchanged through 15 | Escalate suspected loss |
| Interrupted | matched | partial | unknown | unknown | unknown | Wait for rejoin |
| Revoked | matched | denied | unknown | unknown | unknown | Stop disclosure |
| Unconfirmed | missing | complete | A | original | incomplete | Acceptance unknown |
| Unclear | matched | complete | A | unknown | unknown | Verify lineage |

### Read the answers aloud

- **Removed.** Authorized evidence shows an accepted deletion of the *same
  item* at revision 14 on A, with no subsequent replacement through 15.
  Its absence at 15 is consistent with both operations. Leave the deletion
  in place. A proposed deletion or one targeting a different item would
  leave the explanation open.
- **Gap.** A is current through 15, but the available history omits 13 and
  14. Ask the authorized owner to reconcile the gap. The receipt still
  confirms 12. There is no basis to blame a moderator or claim data loss.
- **Namesake.** B's state says nothing about A. Check the intended record
  with the organizer and rejoin A only if authorized. Do not copy the edit
  across boards. If the record is ambiguous, stop here too.
- **Restored.** A separately authorized document restore used a checkpoint
  from before 12. Rejoin and check the new active lineage, which starts
  from that earlier state. The old receipt confirms the old edit only. It neither
  marks the restored board saved nor carries the edit forward. Never replay
  old intent into the new lineage or compare revision numbers across them.
  Neither tabletop role gains restore authority. See [T5 recovery boundaries](../specifications/GB-T5-S1-persistence-recovery-contract.md#5-distinct-recovery-boundaries).
- **Discrepancy.** An authorized, complete account of changes through 15
  says the item should still be present on A in the original lineage.
  The complete read at 15 contradicts that account. Escalate immediately
  as suspected acknowledged loss. The cause remains unproven.
- **Interrupted, Revoked, Unconfirmed and Unclear.** Wait for a complete
  authorized rejoin after interruption. On denial give only access guidance.
  With no confirmation, seek [reconciliation of the original attempt](t13-save-after-restore.md)
  without submitting a fresh copy. With no lineage evidence, ask the
  authorized owner to establish it before comparing revisions.

## Describe the discrepancy without a picture

Use plain text or speech in a private, authorized conversation. Read the
following example in order, pausing after each sentence for correction.

> I received confirmation for an earlier edit. I checked the same board
> and lineage after rejoining. The current read is complete and the item is
> absent. The authorized history says it should still be there. I stopped
> editing. Please investigate possible loss.

Replace any unsupported statement with “I couldn't verify that.” If access
is lost, describe only the access problem. An authorized organizer can read
back the summary or take dictation within the same permissions. No screenshot,
pointer, color or canvas position is needed. See [accessible alternatives](../board-user-guide.md#accessible-options).

## Escalate privately

The participant should flag suspected loss promptly to an authorized
moderator or service owner. The moderator should pass the concern immediately
to the authorized persistence and recovery owners (T5/T11), even if some
observations are unavailable. Seek acknowledgment through an approved private
route. If unavailable, use an approved independent alternate or record the
handoff as pending. Do not claim delivery or promise recovery.

Give the sequence, confirmation status, scope and lineage match or uncertainty,
read completeness, expected versus observed result and impact. Omit board
content, names, account and tenant identifiers, raw receipts, operation IDs,
screenshots, logs, private links, credentials, tokens and session details.
Keep any underlying evidence with its authorized custodians. Send suspected
access or privacy defects through the [private security route](../../SECURITY.md).

The [operator handoff](operator-restore-rejoin.md#escalation-handoff) separates
a deliberate checkpoint restore from disaster recovery. Operators compare
independent acknowledgments with recovered receipts by scoped identity and
durable position. Gaps stay unknown. Verified contradictions or acknowledged
loss at or before the recovery cut or beyond the approved post-cut boundary
require immediate [integrity escalation](../adr/0302-observability-backup-and-recovery.md),
even when a restored view looks healthy.

## Verification handoff

Record the card, role, expected and spoken answer, missing evidence, discrepancy
and next owner using synthetic labels. Leave unobserved results pending.
For [manual verification](../board-user-guide.md#manual-verification), the
guide and feature owners need an approved candidate, exact revisions and
environment, restricted observations and defects. UX and accessibility
reviewers must check keyboard focus, screen reader feedback and the text
alternative with participants on supported clients.

From the repository root run
`python3 -I -B -m unittest discover -s tests/verification -p test_guide_history_lineage.py -v`.
This checks synthetic decisions and local references only. It establishes no
participant, accessibility, authorization, storage, restore, Discord or GoDaddy
result.
