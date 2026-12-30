# Provisional keyboard exercise: follow a presentation

This offline tabletop is for `GB-T13.02.02.V1` (#435). It describes a
fictional keyboard user's intended journey; it is not a run against Guildboard,
Discord, a browser, or assistive technology. The guide's claims remain
provisional. Use its [lock and modes](../board-user-guide.md#lock-and-modes),
[join and draw](../board-user-guide.md#join-and-draw),
[accessible options](../board-user-guide.md#accessible-options), and
[permission recovery](../board-user-guide.md#permission-recovery) claims as
handoffs. This document does not establish that these controls exist or that
any focus or spoken feedback is implemented.

## Setup and reading the exercise

Use only synthetic roles, board state, and viewport descriptions. Imagine a
viewer with read access to one board, a presenter who is currently presenting,
and a writer whose mapped permission is distinct from the viewer's. The viewer
starts in personal navigation. A future implementation would need a keyboard
reachable follow control and a way to inspect its state. No shortcut is
specified or claimed here. Follow state never supplies write permission.

Treat each row below as a planned scenario and expected handoff, not an observed
result. If identity, board read access, current presentation state, mode, or
permissions are unknown, stop and refresh through the eventual authorized flow.
A local viewport movement changes navigation only; it is not an accepted board
edit. To make an edit, check current policy and mode immediately before acting.

## Scenario handoffs

| Scenario | Expected handoff |
| --- | --- |
| VIEWER-JOIN | PERSONAL VIEW; FOLLOW STATUS AVAILABLE |
| UNFOLLOW | PERSONAL VIEW RESTORED |
| PAN-AWAY | FOLLOWING ENDS; LOCAL PAN ONLY |
| REJOIN | CURRENT PRESENTER VIEW; NO WRITE AUTHORITY IMPLIED |
| PRESENTER-LOST | PRESENTATION ENDED OR CHANGED; REJOIN STATE REQUIRED |
| VIEWER-EDIT | DENIED UNLESS CURRENT WRITE AUTHORITY EXISTS |
| WRITER-EDIT | ALLOW ONLY WITH CURRENT WRITE AUTHORITY AND OPEN MODE |
| MODE-INTERRUPTED | UNKNOWN TRANSITION; REFRESH BEFORE RETRY |

1. **VIEWER-JOIN.** The viewer joins the board and stays in personal
   navigation while the presentation is active. They navigate by keyboard to
   the follow status and identify whether they are following. The status must
   be understandable without tracking every viewport frame. The viewer remains
   a viewer; no board content changes.
2. **UNFOLLOW.** For this exercise, the viewer had followed and then moved to
   a personal viewport. They activate the planned **Unfollow** control to
   restore that saved personal viewport. The viewport change is local. The
   exercise assumes the personal viewport was retained; implementation and
   focus behavior are unverified.
3. **PAN-AWAY.** The viewer follows again, then pans locally. A user initiated
   camera move breaks away from following and leaves the viewer's personal
   navigation in control. The viewer can find the changed follow status. This
   is not an edit and creates no accepted board effect.
4. **REJOIN.** The viewer activates the planned **Follow / Rejoin** control.
   If a current authorized presenter viewport is available for the same board,
   lineage, and presentation epoch, the displayed view can move to it. Rejoining
   changes only the viewer's viewport. It does not grant write authority.
5. **PRESENTER-LOST.** The viewer disconnects while following, and the
   presentation ends or changes before reconnect completes. The personal
   viewport is restored for reconnect. The viewer does not apply a cached
   presenter view until an authorized current snapshot confirms the same board,
   lineage, and epoch, and an active presentation is confirmed. If the old
   presentation ended or the epoch changed, discard the old follow state and
   cached view. Check current permissions before any further action.
6. **VIEWER-EDIT.** The reconnected viewer checks the current board mode,
   restrictions, and effective permission before trying to edit. With viewer
   access only, the attempt is denied and causes no accepted board change.
   Following or rejoining cannot change that outcome. A request to draw, where
   available in the current mode, is a separate request and is not a grant.
7. **WRITER-EDIT.** As a contrast, a separate writer checks current scoped
   authority and the active mode. In open mode, a writer with current mapped
   edit authority may submit an edit; only confirmed durable acceptance counts
   as an accepted board effect. If authority is stale, revoked, or the mode is
   locked, the edit is denied. The writer's follow state does not add or remove
   permission.
8. **MODE-INTERRUPTED.** A moderator's mode-change attempt loses its response.
   No one infers whether the transition committed from the missing response.
   The moderator reconnects through the authorized flow, reads current mode
   and permissions, then decides whether a new action is still needed. They do
   not blindly resubmit the stale intent. A mode transition that did commit
   governs later edits; an unconfirmed transition proves neither success nor
   failure.

## Observation record

These columns must be recorded independently during future participant and
client verification. “Expected” is a design handoff only. No screen reader,
keyboard implementation, or real client was exercised for this document.

| Scenario | Visible state | Focus | Spoken feedback | Accepted board effects |
| --- | --- | --- | --- | --- |
| VIEWER-JOIN | Readable board; personal view; follow status available | Keyboard can reach status and follow control; exact order unverified | A concise state is available without per-frame announcements; unverified | None |
| UNFOLLOW | Personal viewport restored; not following | Focus remains on the activated control or a meaningful successor; unverified | Personal view / not-following state; unverified | None |
| PAN-AWAY | Local viewport; not following | Pan interaction and follow status remain discoverable; unverified | Break-away state may be announced once; unverified | None |
| REJOIN | Current presenter view when same active stream is confirmed | Rejoin control remains usable and focus stable; unverified | Following/current presenter state; unverified | None |
| PRESENTER-LOST | Personal view; stale stream hidden pending current state | Focus moves only if its target is withdrawn; exact behavior unverified | Reconnecting or changed presentation state; unverified | None |
| VIEWER-EDIT | Viewer permission and denial state | Denial is associated with the attempted action; unverified | Current reason is available without implying a grant; unverified | No edit accepted |
| WRITER-EDIT | Current mode and pending or confirmed save state | Writer retains a meaningful focus target; unverified | Pending and durable acceptance are distinguishable; unverified | Only a confirmed authorized edit |
| MODE-INTERRUPTED | Transition outcome unknown until refresh | Focus remains usable during recovery; unverified | Outcome unknown and refresh needed; unverified | None inferred before authoritative state |

Record actual visible output, focus target and order, spoken output, and
accepted board effects as separate observations. If a client lacks an expected
control, focus target, or announcement, record the gap rather than treating the
scenario as passed. Keep private board content and account identifiers out of
public evidence.

## Evidence limits and owners

The [T6 presentation contract](../workstreams/T6.md#orthogonal-presentation-disconnect-grace-and-follower-rejoin)
and [ADR 0202](../adr/0202-modes-and-presentation.md) describe proposed stream,
reconnect, viewport, and mode semantics. The T6 workstream records historical
offline models and says programmatic camera application versus a real user
gesture remains unproven in real browsers. Those models do not show that an
integrated product or Discord Activity behaves this way. ADR 0202 is marked
proposed in this checkout.

The [T7 shell presentation contract](../workstreams/T7.md#gb-t7s1-v1-shell-presentation-contract)
contains a synthetic shell fixture and proposed focus and feedback rules. T7
records that its fixture does not establish Excalidraw integration, real
Discord, screen-reader, touch, device, or human usability results. The guide's
[accessible options](../board-user-guide.md#accessible-options) likewise says
supported shortcuts and practical alternatives remain unresolved. No shipped
shortcut is specified, and there has been no successful assistive technology
test for this exercise.

This deliverable is documentary evidence only. The guide verification owner
under #435 and T6/T7 feature owners still need an implemented candidate, an
approved client and assistive technology matrix, independent participant
observations, and exact revision and raw outcomes. Real Discord behavior,
physical devices, focus, spoken output, mode races, reconnect behavior, and
accepted writes remain not proven. The T6/T7 links above identify the open
consumer evidence; this exercise does not close those handoffs.

## Local evidence

Run the focused offline checks from the repository root:

```sh
python3 -B -m unittest discover -s tests/verification -p test_t13_follow_presenter.py -v
```

They check local Markdown links, exact scenario handoffs, the observation table,
and the presence of the T6/T7 limitation notices. They do not execute a board,
validate screen reader output, establish browser or Discord behavior, or prove
authorization. Hosted CI and the owner/consumer review required by the issue
remain pending.
