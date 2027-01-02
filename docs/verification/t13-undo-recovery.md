# Shared editing: deciding what can be undone

This participant walkthrough is a provisional explanation of the accepted
server-authority requirements and unresolved canvas behavior. The
[board guide](../board-user-guide.md#save-and-history) is also provisional.
The [accepted API and authority handoff](../adr/0120-api-and-bot.md) and
[persistence and recovery contract](../specifications/GB-T5-S1-persistence-recovery-contract.md)
require server-confirmed durable acceptance, scoped reads, and no replay of old
intent after a lineage change. They do not show that a deployed board currently
implements undo or history controls. The [canvas undo decision](../adr/0201-canvas-schema-adapter-undo.md)
is still proposed; its described behavior remains a requirement, not product
evidence.

## Timeline

1. **Tentative local change.** You move a shape. Until the board confirms a
   durable receipt for that operation, treat the movement as a draft. If you
   discard it, the editor should return to the accepted view. Discarding a
   draft does not reverse an accepted operation.
2. **Confirmed acceptance.** The server returns a matching durable receipt and
   the accepted change is applied to the readable board lineage. Only then may
   the interface call this edit saved. An animation, local preview, timeout,
   or response without a matching receipt is not confirmation.
3. **Another person edits later.** They move the same shape after your accepted
   change. Your accepted edit remains in history, and their later edit is now
   part of the current board state. Asking to undo your earlier edit must not
   silently overwrite their newer change. The server-authorized inverse
   operation should report a conflict if its expected element revision is
   stale; keep the current accepted board as-is.
4. **The target is deleted.** A participant deletes that shape. Its old
   element identity is a tombstone. Undo must not make that deleted identity
   live again. A contract-compliant undo of a deletion would need to create a
   copy with a new identity, but this user-facing flow is unresolved until the
   product exposes and verifies that action.
5. **Lost response.** You ask to undo an accepted edit, then the response is
   lost. The result is unknown, not “saved” and not “failed.” Do not submit a
   different undo or replay a reconstructed edit. The client should reconcile
   the original operation identity with a matching receipt or definitive
   pre-commit failure, while read access remains authorized. Until then, show
   that undo operation's outcome as unresolved; this does not freeze other
   accepted board updates. Continue applying authorized accepted events in
   order. If the board is restored or the client otherwise must rejoin, rejoin
   to the current lineage before rendering its newly verified accepted state.
   A receipt found later settles only the original undo operation; it does not
   establish the current board state or replace current-lineage recovery.

## Choose the action

- **Discard a draft:** use the visible discard/cancel action only while the
  local change has not been confirmed accepted. If status is pending or
  unknown, first let the client reconcile that same operation; discarding a
  preview cannot cancel a server commit that may already have happened.
- **Ask to undo an accepted change:** use the product's undo action, if it is
  available for that accepted operation. Undo is a new server-authorized
  operation with current revision preconditions. A conflict means another
  accepted edit changed the affected object; do not retry by replacing the
  whole board or by restoring an old snapshot.
- **Request help with board history:** ask an authorized moderator or board
  administrator to inspect the board's available history when you cannot
  identify the accepted operation, when a conflict needs context, or when the
  outcome remains unknown. Requesting history help does not itself change the
  board. History visibility is permission-scoped, and a moderator should not
  promise a restore or expose entries the requester cannot read.

## Permission branches

- **Viewer branch:** a viewer may inspect only history the server permits them
  to read. They cannot submit undo or other content writes, even if a control
  is visible or a client sends a forged request. Ask an authorized board
  moderator for help instead.
- **Access-loss branch:** if your write access expires or is removed, stop
  submitting edits. The server must refuse further writes. The accepted
  operation may still have committed before access was lost, so a missing
  response does not settle its outcome. If read access is also gone, do not
  infer success or failure from a hidden history result; ask an authorized
  administrator to restore appropriate access or review the history. Proposed
  canvas behavior clears local undo history on access loss; the running
  product's behavior is unverified.

## Keyboard alternative

The local ordinary-keyboard probe found that its visible Undo button could be
reached by Tab navigation. In that probe, Enter removed the edit and moved
focus to the page body; Space kept the scene and Undo focus without undoing.
The keyboard path remains unverified until the product's activation and focus
behavior is tested. These results do not establish support across browsers,
Discord clients, assistive technologies, or screen readers. See the
[dated canvas probe](../research/canvas-feasibility.md#ordinary-keyboard-navigation-to-undo-2026-11-17).

## Synthetic case expectations

These are walkthrough checks, not an execution of a board service.

| Case | Expected participant guidance | Safety invariant |
| --- | --- | --- |
| A tentative move is discarded | Return to accepted state; do not call it an undo of accepted history | No overwrite |
| A later participant changed the same shape | Explain conflict and preserve the newer accepted edit | No overwrite |
| The target was deleted | Keep the tombstone; any future supported undo needs a new identity | No resurrection |
| An undo response was lost | Keep the original operation unresolved until same-operation reconciliation | No false save confirmation |
| A restore or later accepted edit arrives while the undo response is lost | Keep that undo unresolved, but apply ordered authorized updates or rejoin and render the verified current lineage | No frozen or stale accepted view |
| A viewer asks to undo | Deny the write and offer authorized history help | No unauthorized mutation |
| Write access is lost during uncertainty | Stop writes; do not claim success based on unavailable history | No false save confirmation |

## Unresolved behavior

No deployed product undo, receipt reconciliation, history interface, viewer
history policy, access-loss UI, or cross-client keyboard behavior is proven by
this document. The synthetic cases check wording and scenario coverage only;
they cannot prove that a server refuses stale writes, preserves tombstones,
returns durable receipts, or enforces read permission. The canvas implementation
and its focused runtime verification remain open under
[GB-T3.03.02.T1](https://github.com/CompleteTech-DiscordApps/guildboard/issues/119).
