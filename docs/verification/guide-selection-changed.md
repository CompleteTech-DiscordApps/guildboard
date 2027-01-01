# GB-T13.02.02.V1 — Selection changed before a compound move

**Evidence level: synthetic offline rehearsal.** Use this exercise when a
collaborator removes one object from a participant's selected set while the
participant is preparing a multi-object move. It follows the board guide's
[join and draw](../board-user-guide.md#join-and-draw), [save and history](../board-user-guide.md#save-and-history),
[accessible options](../board-user-guide.md#accessible-options), and
[permission recovery](../board-user-guide.md#permission-recovery) guidance.
It uses the accepted [T0 compound atomicity rule](../workstreams/T0.md#contracts-and-recorded-status):
a compound applies all changes or none. The exact editor mapping and conflict
presentation remain unproven; the related [T4 protocol ADR](../adr/0200-realtime-protocol-and-contracts.md)
is proposed and does not establish shipped behavior.

This is a paper exercise with synthetic objects and actors. It does not
prescribe UI labels, shortcuts, tool names, dialog names, or a particular
selection-removal gesture. On a candidate product, use only controls and
feedback that are actually present, and record their observed names separately.

## Setup

Use a fictional board containing objects `shape-A`, `shape-B`, and
`shape-C`. Participant Rowan can currently read and write the board. Rowan
selects A and B and starts a move. Collaborator Jules removes B from the
board before Rowan confirms. The identifiers and actors are synthetic.

For each path, first establish that the intended board is the one Rowan is
authorized to read. Keep the intended survivor A distinct from the removed B.
Do not infer that a local selection or preview is accepted board state.

## Paired pointer and keyboard rehearsal

| Moment | Pointer path | Keyboard path | Expected interpretation |
| --- | --- | --- | --- |
| Inspect | Use the available pointer interaction to inspect the current board and identify A and B. | Navigate the available board view with the keyboard and identify A and B using information the candidate exposes. | If board identity or object identity is unclear, stop before preparing the move. Do not guess control names or key bindings. |
| Prepare | Select A and B and begin the intended multi-object move using the available pointer interaction. | Reach and use the candidate's available keyboard path to select A and B and begin the same intended move. | A displayed tentative position is a **local preview**, not a confirmed change. If there is no keyboard path, record that gap; do not invent one. |
| Collaborator changes board | Jules removes B before Rowan confirms. | Jules removes B before Rowan confirms. | Rowan's earlier selection may now be stale. Observe any candidate feedback without assuming it is a server decision. |
| Resolve | Before confirming, inspect the current authorized board state. Remove B from the intended set if it is still present in the selection and reselect only A through available pointer interactions. | Before confirming, inspect the current authorized board state. Use the available keyboard path to leave B out and retain only A. | Reconciliation is based on the current board, not on the old preview. If current state cannot be read, stop. |
| Confirm and observe | Submit the remaining intended move only after the current state and selection are clear. | Submit the remaining intended move only after the current state and selection are clear. | An explicit rejection of the compound means none of that compound was accepted. A timeout or missing acknowledgment means **unknown outcome**. Only a durable confirmation establishes a **confirmed change**. |

If the candidate reports a rejected compound because B changed or disappeared,
discard the local preview, inspect the current board, and reselect the intended
survivors before creating a new deliberate action. Atomicity means the rejected
compound contributes no partial movement of A. It does not establish which
error message, visual treatment, or selection behavior a product uses.

If confirmation is interrupted, retain the original action identity and
preconditions if the candidate exposes them. Do not issue a fresh copy or
assume rollback. Reconcile through the supported authorized recovery path. A
visible position, another participant's report, or a read denial cannot settle
whether the original action committed. After a settled outcome, inspect the
current board and explicitly choose any new action.

## Machine-readable example traces

These JSON examples are scenario inputs and expected participant next steps,
not product event payloads or wire schemas. Each trace keeps preview, rejection,
uncertainty, and confirmed state separate. The companion test checks the
examples against independently declared expected outcomes.

```json
[
  {
    "id": "compound-rejected-selection-changed",
    "event": "collaborator removes B before confirmation",
    "read_access": true,
    "write_access": true,
    "preview": "A and B appear at tentative moved positions",
    "outcome": "rejected_compound",
    "expected": {
      "accepted_changes": [],
      "next_step": "inspect current board, reselect intended survivors, then make a deliberate new action",
      "may_retry_uncertain_action": false
    }
  },
  {
    "id": "confirmation-outcome-unknown",
    "event": "confirmation response is interrupted after submission",
    "read_access": true,
    "write_access": true,
    "preview": "local preview remains visible",
    "outcome": "unknown",
    "expected": {
      "accepted_changes": "unknown",
      "next_step": "reconcile the original action and current board through the supported authorized path",
      "may_retry_uncertain_action": false
    }
  },
  {
    "id": "write-access-lost-before-confirmation",
    "event": "write access is revoked before confirmation",
    "read_access": true,
    "write_access": false,
    "preview": "local preview may remain visible",
    "outcome": "not_confirmed",
    "expected": {
      "accepted_changes": "unknown if an earlier submission was already in flight; otherwise none",
      "next_step": "stop writing, inspect only currently readable board state, and ask an authorized moderator to review access",
      "may_retry_uncertain_action": false
    }
  },
  {
    "id": "read-access-lost-during-reconciliation",
    "event": "read access is revoked before the result can be inspected",
    "read_access": false,
    "write_access": false,
    "preview": "stale local preview may remain visible",
    "outcome": "unknown",
    "expected": {
      "accepted_changes": "unknown",
      "next_step": "stop inspecting and writing; request authorized help without probing or relying on the stale view",
      "may_retry_uncertain_action": false
    }
  },
  {
    "id": "survivor-move-confirmed",
    "event": "after reconciliation Rowan deliberately moves A and receives durable confirmation",
    "read_access": true,
    "write_access": true,
    "preview": "A appears at a tentative moved position before confirmation",
    "outcome": "confirmed",
    "expected": {
      "accepted_changes": ["A moved"],
      "next_step": "inspect the confirmed current board state",
      "may_retry_uncertain_action": false
    }
  }
]
```

The write-loss trace distinguishes a revoked write before any submission from
an already in-flight request: the former has no accepted change; the latter
can remain unknown until authorized reconciliation. The read-loss trace does
not use a stale view to infer state and reveals no protected board details.

## Observation worksheet

Keep observations synthetic until an authorized candidate exists. Record the
actual candidate revision and environment for any later product run.

| Path and trace | Candidate revision / environment | Observed selection and preview | Outcome evidence | Next step observed | Open issue / owner |
| --- | --- | --- | --- | --- | --- |
| Pointer: rejected compound |  |  |  |  |  |
| Keyboard: rejected compound |  |  |  |  |  |
| Pointer: unknown outcome |  |  |  |  |  |
| Keyboard: unknown outcome |  |  |  |  |  |
| Write access lost |  |  |  |  |  |
| Read access lost |  |  |  |  |  |

## Limits and handoff

This rehearsal checks documentary examples only. It does not execute a running
Guildboard, establish an editor control or keyboard binding, prove compound
rejection, durable storage, permission enforcement, collaboration ordering,
browser behavior, Discord behavior, or accessibility acceptance. T0 records
the accepted all-or-none compound invariant; T3/T4 still own its exact editor
and protocol mapping. The guide verification owner for
[GB-T13.02.02.V1 (#435)](https://github.com/CompleteTech-DiscordApps/guildboard/issues/435)
and the relevant editor, persistence, authorization, and UX owners must run
the scenarios against an implemented candidate and retain exact revision,
environment, raw outcomes, and unresolved checks. External and real-device
verification remains pending.
