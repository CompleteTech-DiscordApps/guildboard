# When you lose connection while following a presenter

**Provisional paper rehearsal · GB-T13.02.02.V1 (#435) · synthetic evidence.**
Use one row at a time. Say what you can see, who is presenting, what you
may do and what happened to your edit. These are expected decisions for
review. No Discord client, board service or assistive technology was run.

## Before the interruption

On Guild A’s Board Blue, your personal view is the overview. You have
permission to edit and send a label change called **E**. You choose to
follow Ash in presentation P1 and see a close-up. Your connection drops
before the service confirms E. The last picture shows the old view.
It cannot tell you who is presenting now or whether E was saved.

**Pause here.** E went from pending to unknown. While access is uncertain,
expect the board, presenter, controls and save details to be hidden,
including in announcements. Stop if stale content remains available.
Do not use it, share it or send another copy of E.

## Before resuming

1. **Check access first.** Verify the account, guild, channel and intended
   board through the supported rejoin process. Wait for fresh read access
   and current board state from the service. If either is missing, use the
   stop rows below. A connection indicator alone is insufficient.
2. **Check your view and the presenter separately.** Start in personal
   navigation. Check whether a presentation is active and who leads it.
   Even the same name can appear in a new presentation. Following is an
   explicit choice. If the presenter or follow state is unclear, pause.
   The exercise leader checks the fresh authorized snapshot for the same
   guild, board, lineage and presentation epoch. Lineage identifies the
   board history. The epoch distinguishes presentation runs such as P1
   and P2. A change to either rules out using the previous close-up.
3. **Check permission before drawing.** Review [board access](../board-user-guide.md#join-and-draw),
   current mode, restrictions, lockdown and any grant or expiry.
   [Following gives no edit permission](../board-user-guide.md#lock-and-modes).
   Wait for current write authority before making a new edit.
4. **Check E separately.** Use [save status and history](../board-user-guide.md#save-and-history)
   for the original action. A matching service receipt confirms durable
   acceptance in its original board history. After a restore, an old receipt
   cannot establish the current contents. Reconcile with the active board
   and keep the old edit out of the restored history.

## Five independent returns

Reset to the original interruption for each row. The exercise leader
supplies the access and E columns independently. Keep hidden results
out of the participant’s announcements.

| Outcome | Local view | Current presenter | Board access | Edit E | Next step |
| --- | --- | --- | --- | --- | --- |
| Same presentation | Personal | Ash (P1) | Open, can edit | Unknown | Choose whether to follow Ash |
| Presenter handoff | Personal | Bay (P2) | Locked, read only | Accepted | Choose whether to follow Bay |
| Presentation ended | Personal | None | Open, can edit | Rejected | Navigate independently |
| Board unavailable | Hidden | Unknown | Unverified | Unknown, hidden | Stop and check context |
| Read access lost | Hidden | Withheld | Denied | Unknown, hidden | Stop and request access review |

- **Same presentation.** You can stay at the overview even if Ash is still
  presenting the close-up. Wait for reconciliation. If a verified retry is
  offered, use only the original unresolved action with its original identity.
- **Presenter handoff.** A moderator replaced Ash while you were offline.
  Disregard the old view. E committed before the lock and its receipt is now
  available. You can follow Bay or stay independent. You cannot edit.
- **Presentation ended.** There is nobody to follow. A separate definitive
  rejection settles E. Review the reason and current board before deciding
  whether to make a new authorized edit.
- **Board unavailable.** Leave the cause open. Check the intended account,
  guild and board with the organizer using [access recovery](../board-user-guide.md#permission-recovery).
  Avoid guessing whether a board exists elsewhere.
- **Read access lost.** Ask an authorized administrator to review access.
  Discard the old presenter view. A denial cannot settle E.

**For both stop rows**, stop viewing, following, editing and retrying.
Return to step 1 when access can be checked again.

## Verify context without viewport motion

Rehearse the [accessible alternatives](../board-user-guide.md#accessible-options)
with the canvas covered. Using only the keyboard, track visible focus to
the connection status and, if authorized, the board and presentation
information. If a presentation is active, read the follow control’s
accessible name and state before activating it. Check that focus stays
usable after a status change.

With a screen reader, listen for the interruption and reread the status
text after reconnecting. For the handoff, try to report “Board Blue,
personal view, Bay presenting, locked, read only, E accepted.” After a
deliberate choice to follow, verify the announced follow state even if
Bay stays still. For either stop row, expect only a safe access message
and help option. Check that focus and speech reveal no stale details.

If a check is missing or contradictory, pause and record the gap. With
confirmed read access, ask the organizer for a text summary in an
authorized channel. A summary cannot confirm permission or a save.

## Evidence still needed

[Presentation recovery](../adr/0202-modes-and-presentation.md) and the
[Activity interface](../adr/0400-activity-interface.md) describe the design.
Exact labels, shortcuts, focus recovery, announcements and supported clients
remain unresolved in this rehearsal. For [manual verification](../board-user-guide.md#manual-verification),
the guide and accessibility owners still need participant runs. Record the
row, guide and candidate revisions, client and input method, expected and
observed feedback, defects and redacted evidence references. Mark unobserved
steps as pending.

Run the offline document checks from the repository root.

```sh
python3 -I -B -m unittest discover -s tests/verification -p test_guide_presentation_disconnect.py -v
```
