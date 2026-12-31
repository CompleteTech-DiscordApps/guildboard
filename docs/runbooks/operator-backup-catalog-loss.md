# Paper exercise: local backup catalog loss

**Evidence level: synthetic tabletop and temporary-file byte checks only.**
This exercise does not contact a provider, use real keys, or perform a restore.
Use invented attempt IDs and opaque contents. Do not enter credentials, key
material, customer data, or real storage locations in the worksheet.

Use this when the local catalog is gone but off-host copies are reported
available. Follow the [operations backup, recovery and rollback guidance](../godaddy-operations-guide.md#backups-recovery-and-rollback)
and the [offline backup inventory check](../verification/t11-backup-inventory.md)
for the surrounding requirements. This worksheet does not replace those
procedures or establish an operational recovery authorization.

## Exercise setup

The facilitator supplies a synthetic target scope and a declared recovery
lineage. Each operator independently fills one attempt row from the provided
evidence packet before discussing a candidate. Keep byte verification results
in the inventory column; record trust and selection decisions separately.

Target scope for this paper exercise:

| Field | Synthetic target |
| --- | --- |
| Guild / board | `guild-demo` / `board-demo` |
| Required lineage | `lineage-blue` |
| Required replay interval | positions 41 through 43, inclusive |
| Required artifacts | `base.sql`, `replay-41.bin`, `replay-42.bin`, `replay-43.bin`, `asset-7.bin` |
| Independent evidence | externally retained manifest identity and signature status, cut and lineage record, and key-recovery observation |

For every attempt, record:

| Attempt ID | Operator | Copy/generation and observation time (UTC) | Independent manifest ID and authenticity evidence | Artifact names, byte lengths and digests | Replay start–end and gaps | Key-recovery observation (no key values) | Local byte-check result | Scope/lineage trust decision | Candidate decision and reason |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
|  |  |  |  |  |  |  |  |  |  |

Do not infer the newest copy is the best candidate. “Newest” is only an
observation about time. Compare the independently evidenced scope, lineage,
consistent cut, replay continuity, referenced assets, manifest authenticity,
and key recovery. Mark unknown evidence as unknown; do not fill gaps by
guessing.

## Synthetic evidence packet and decisions

The facilitator gives operators these invented records. They are intentionally
small and do not describe an actual backup format or provider.

| Attempt | Observation | Independent records | Local files and replay | Key-recovery observation | Byte check | Trust decision |
| --- | --- | --- | --- | --- | --- | --- |
| `try-A` | Copy `copy-17`, observed 12:10 UTC | Manifest `manifest-17` is independently retained and authenticated; it binds `guild-demo`, `board-demo`, `lineage-blue`, cut 43, the exact five-member inventory, and the asset reference | Exact required names and digests; replay 41–43 is contiguous | Authorized custodian reports the recovery path was tested for this synthetic generation; no key material is recorded | Pass against the independent manifest inventory | Intact candidate for the declared scope and lineage, subject to normal authorized isolated verification; this paper outcome is not restore approval |
| `try-B` | Copy `copy-18`, observed 12:40 UTC | No independent manifest or authenticated record survives; the copy carries a self-described inventory only | Local files match that self-described inventory; replay claims 41–44 | Availability is asserted but no independent recovery observation exists | Pass only against the copy's own untrusted inventory | Newer but unverified. A local byte pass cannot authenticate the inventory, establish the cut, prove continuity, or authorize recovery |
| `try-C` | Copy `copy-16`, observed 11:55 UTC | Manifest `manifest-16` is independently retained and authenticated for `guild-demo`, `board-demo`, `lineage-green`, cut 43 | Exact bytes and a contiguous replay 41–43 for `lineage-green` | Recovery path observed for that generation | Pass against its independent manifest inventory | Valid bytes for another lineage. It does not satisfy the declared `lineage-blue` target |
| `try-D` | Copy `copy-15`, observed 11:20 UTC | Independent manifest `manifest-15` is retained and authenticated for the target lineage and cut 43 | One asset is truncated; inventory differs from manifest | Recovery observation recorded as available | Fail (length mismatch) | Reject this copy as an intact candidate even though its manifest is trusted |

The manifest-less branch is the key discussion: the local verifier can compare
files with expected names, sizes, and digests supplied to it, but it cannot
decide whether those expectations came from an independent trusted source. If
the catalog and every independent manifest are lost, preserve copies and
record the evidence gap. Do not promote a copy based only on checksums found
inside that same copy. Escalate for an independently authorized recovery
decision; absent that evidence, the outcome remains **no verified candidate**.

## Operator debrief

Each operator should explain which evidence came from outside the copy, what
the local byte check established, and why that result did or did not establish
trust for the target lineage. Compare disagreements in the evidence fields,
not just the final candidate label. Record missing evidence, owner, and next
action. A trusted manifest plus passing bytes still does not by itself prove
decryption, semantic replay, consistent database/assets, deletion-marker
reconciliation, audit continuity, or an isolated restore. Those remain gated
by the applicable contracts and approved operational procedure.

## Offline reproduction

From the repository root, run:

```sh
python3 -B -m unittest discover -s tests/verification -p test_operator_backup_catalog_loss.py -v
```

The accompanying test uses temporary synthetic directories and the existing
`verify_inventory` helper. It asserts byte outcomes for independent expected
inventories and separately records that passing bytes do not settle the
worksheet's trust decision. It is not a cryptographic signature test, key
recovery, provider check, replay execution, or restore rehearsal.
