# Operator tabletop: database success, incomplete asset copy

**Evidence level: synthetic tabletop and temporary-file byte checks only.**
This exercise creates no backup, contacts no provider, changes no retention, and
does not perform or claim a restore. Use only the synthetic names and evidence
below. The times are exercise observations, not approved schedules or recovery
objectives.

The scenario follows one database generation whose status reports success while
its referenced asset transfer is still incomplete. The operator keeps three
facts separate: bytes reported or observed as copied; exact inventory coverage
verified against an independent expected inventory; and restore readiness under
the accepted T11 contract. The existing [offline inventory check](t11-backup-inventory.md)
can establish the second fact for a quiescent temporary bundle. It does not
establish the third.

## Synthetic evidence packet

The declared exercise scope is `scope-demo`, generation `gen-204`, lineage
`lineage-copper`, and database cut `cut-204`. The independent expected inventory
for the cut contains `base.sql`, `replay-2041.bin`, and the referenced
`asset-12.bin`, with an expected byte length and SHA-256 digest for each. These
names and values are synthetic. The inventory is supplied separately from the
bundle so a copy cannot validate itself.

| Observation (UTC) | Evidence received | Inventory result | Operator disposition |
| --- | --- | --- | --- |
| 01:00 | The database job for `gen-204` reports success. Its database and replay bytes arrive. Transfer status for `asset-12.bin` is pending. | Missing member: no complete inventory check is possible. | Record database-job success as that job's outcome only. Mark the generation incomplete and not eligible. Keep the transfer and verification states distinct. |
| 01:08 | Transfer telemetry reports 3 of the expected 8 synthetic asset bytes copied. The bundle still has no `asset-12.bin`. | Missing member; check fails. | Record observed bytes copied, but do not count them as verified asset coverage. Preserve this partial generation for investigation and retain the older verified generation. |
| 01:12 | An independently collected inventory reports that `asset-12.bin` should be present with the expected length and digest. A separate local observation shows the member is still absent. | Missing member; check fails against the independent inventory. | Reconcile the independent discrepancy and leave the expected job investigation open. Do not let the successful database status or the previous recovery point mask it. |
| 01:20 | A resumed transfer creates `asset-12.bin`, but the file has fewer bytes than the independent inventory requires. | Wrong length; check fails. | Keep `gen-204` ineligible. Preserve the incomplete copy and its evidence; do not overwrite the older verified generation. Escalate an integrity failure immediately if the evidence indicates corruption or acknowledged data loss; otherwise follow the approved missing/failed-job route. |
| 01:35 | A later transfer has the expected length, but an equal-length byte comparison yields a different digest. | Mismatched content; check fails. | Treat length as insufficient. Retain the mismatch result, do not substitute this asset into a supposedly complete generation, and keep recovery blocked on this candidate. |
| 02:10 | A replacement attempt `gen-205` has the expected database cut and required replay plus the referenced asset. The independent inventory for this replacement is available and the temporary bundle is quiescent. | Complete names, lengths, and digests; check passes. | Record `gen-205` as byte-complete against the supplied inventory. It can proceed to the remaining independent qualification checks; the byte pass alone does not establish restore readiness. |

The later complete replacement does not retroactively make `gen-204` complete
or clear its failed attempt record. Keep generation IDs and attempt outcomes
separate. Keep every older verified copy that may still be eligible until the
authorized recovery decision confirms which generation and lineage meet the
incident's needs. Do not delete, replace, or change retention in this tabletop.

## Answer key

| Case label | Checker observation | Tabletop decision |
| --- | --- | --- |
| `missing` | Fail: required asset is absent from the expected inventory. | Incomplete coverage even if some bytes were copied; not restore-ready. |
| `wrong-length` | Fail: asset exists, but its length mismatches the independent expectation. | Incomplete coverage; preserve evidence and keep candidate ineligible. |
| `mismatched-digest` | Fail: asset length matches, but its digest mismatches. | Incomplete coverage; equal length does not qualify the asset. |
| `complete` | Pass: expected names, lengths, and digests match; bytes are verified against the supplied inventory. | Inventory coverage passes; restore readiness still needs separate scope, lineage, off-host, key, authority, isolation, audit, and restore evidence. |

## Decision points

1. **Database job says success, asset copy is delayed.** Record the database
   result and asset-transfer result independently. The generation is not a
   complete recovery point while a referenced asset is missing or unverified.
   If the expected finish deadline is reached without a verified receipt, open
   or keep the missing/failed-job investigation even if an older verified point
   is still fresh.
2. **Independent inventory says the asset should exist, local bundle does not.**
   Record the discrepancy with the generation and observation time. Keep the
   expected job identity and independent inventory evidence. Do not infer that
   a transfer counter, source-side file, or self-described manifest proves
   off-host availability.
3. **A transfer resumes but length or digest disagrees.** The member remains
   unverified. Preserve the captured evidence and incomplete generation. A
   known integrity failure or acknowledged loss outside an approved trial
   boundary requires immediate escalation under the T11 contract. A partial
   transfer by itself is not evidence that the bytes are corrupt; classify the
   outcome using the available evidence and the approved incident route.
4. **A later replacement passes the byte check.** Record it as a new attempt.
   Verify that its independently authenticated manifest binds the expected job,
   deployment, profile, scope, lineage, cut, required replay range, and every
   referenced asset. Confirm off-host availability to the designated recovery
   role and the key-recovery observation. Then follow the approved isolated
   restore procedure, including its isolation, authority, deletion/revocation,
   audit continuity, and canary checks. Until those observations exist, report
   byte-complete coverage, not restore-ready.

For each attempt, the recovery operator still needs the matching expected job,
deployment and profile; generation and lineage; database cut; first and last
required replay positions and continuity; independent manifest identity and
authenticity evidence; exact artifact names, lengths and digests; asset
references at the cut; completion and verified recovery-point timestamps;
off-host availability; and a key-recovery observation without recording key
material. Restore readiness additionally needs the applicable isolated target
proof, current deletion/revocation/policy evidence, audit continuity and
independent restore verdict. Unknown evidence stays unknown and blocks
qualification.

## Offline reproduction

From the repository root, run:

```sh
python3 -B -m unittest discover -s tests/verification -p test_operator_partial_backup.py -v
```

The companion test uses temporary synthetic flat bundles with the existing
`verify_inventory` checker. It observes missing, wrong-length, equal-length
mismatched-digest, and complete cases against an independently supplied
inventory, then checks that the tabletop's answer key matches those results.
This is a local byte-inventory observation only. It does not verify manifest
authenticity, transfer completion at an external destination, decryption,
database semantics, replay execution, isolation, or recovery objectives.
