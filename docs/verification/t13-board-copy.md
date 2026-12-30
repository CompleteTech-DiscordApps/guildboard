# Provisional tabletop: duplicate a board with private assets

This synthetic exercise follows the [board guide's board management and
save/history guidance](../board-user-guide.md#manage-boards) and the [T5
board lifecycle and persistence rules](../workstreams/T5.md), including the
[GB-T5.S1 persistence and recovery contract](../specifications/GB-T5-S1-persistence-recovery-contract.md).
The contract requires an authorized source read, destination write, validated
assets, and new scoped references for duplication. These are planned
requirements, not evidence of a working product. The exercise does not
establish actual controls, copy semantics, or client behavior. Use synthetic
identities and asset descriptions only.

## Roles and setup

- **source reader** Rae can currently read source board `Source-A` and its
  private asset `Asset-A` in synthetic guild `Guild-X`.
- **destination administrator** Dee can currently write to destination board
  `Destination-B` in `Guild-X` and is authorized to duplicate boards.
- **viewer** Vik can read `Destination-B` only. Vik cannot read `Source-A`
  or another board and has no write authority.

The names are labels for this exercise, not product UI labels or identifiers.
The asset is represented only by a synthetic opaque reference and digest; no
asset bytes or private content are included. The exercise assumes no product
implementation and does not infer access from a displayed name or a client
claim.

## Walk the branches

For each branch, first establish the exact guild and source/destination board
scope and the person's current authority. A result for one board does not
authorize a read or mutation on another. Treat unavailable or ambiguous results
as unresolved; do not start a new duplicate with a fresh identity merely to see
whether the first attempt happened. The product's supported reconciliation and
retry procedure remains to be verified.

| Branch ID | source reader | destination administrator | viewer |
| --- | --- | --- | --- |
| `COPY_CONFIRMED` | Confirm only that current source read authority permitted the source-side work. Do not treat source access as proof of destination publication. | Verify the authorized outcome is scoped to `Destination-B` and that the copy has new destination-scoped references to validated assets. Do not infer that the source was changed. | After current read access to `Destination-B` is established, verify only the destination state and its permitted asset references. Do not use the copy result to infer source contents. |
| `SOURCE_ASSET_INACCESSIBLE` | Stop at the inaccessible asset. Do not infer its contents or substitute a guessed reference. | Treat the copy as not confirmed. Check the scoped result and current source/destination authority before any supported retry; require the asset check to be resolved. Do not publish a partial copy as complete. | See no source asset or source diagnostic. A missing or unavailable asset in the destination does not grant a source read. |
| `DESTINATION_WRITE_WITHDRAWN` | Source read permission does not authorize destination publication. | Stop after write authority is lost. Do not retry, publish, or infer success from source-side preparation. Re-establish current destination authority and inspect the authorized outcome before any supported new attempt. | Continue to treat any prior destination view as only what was previously authorized. New or cached details do not prove that the copy committed. |
| `AMBIGUOUS_RESULT` | Do not repeat or widen the source read to settle the destination outcome. | Keep the original attempt unresolved. Check the exact scoped destination and the supported reconciliation record, if available; preserve the original operation identity if the implementation exposes one. Do not submit a fresh duplicate or claim success/denial from a timeout. | A partially rendered or stale destination view cannot settle the operation. Wait for a complete authorized destination state before describing it. |
| `SOURCE_ACCESS_LOST` | Stop accessing source content and assets. Prior access is not continuing authority and does not establish current source state. | Do not use the source reader's previous access as current source authorization for a retry. Check whether a prior copy was durably confirmed; otherwise leave its outcome unresolved until current authorized evidence is available. | Read only `Destination-B` under current viewer access. Do not receive source details or infer that source access loss reversed a confirmed destination copy. |

## Distinguish the operation

- A **board copy** is a destination board operation. The exercise expects an
  authorized source read and destination write, validated assets, and newly
  scoped destination references. Confirmation must identify the destination
  outcome; source preparation alone is insufficient.
- A **channel default change** changes which board a channel selects by
  default. It is not evidence that board content or assets were copied. Check
  the authorized outcome and scope separately; T5's channel-default handoff
  notes unresolved implementation and clear-default decisions.
- A **restore** changes the active document lineage from a verified checkpoint
  under the restore rules. It is not duplication into a destination board.
  Checkpoint verification, restore authority, lineage transition, and
  rejoining the active state are separate requirements.

## Evidence boundary

The companion test checks this document's local reference integrity and that
all three roles and five branches are covered. A passing test establishes only
textual structure. It does not establish authorization, private asset
isolation, durable copy behavior, concurrency, safe retry, or actual UI flow.
Real client and server verification remains pending with the relevant T5,
identity/authorization, and documentation owners. The current board guide also
marks board workflows as planned and unresolved.
