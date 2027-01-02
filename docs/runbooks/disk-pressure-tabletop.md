# Disk pressure tabletop: offline decision exercise

This paper exercise extends the [operations runbook](README.md#resource-and-disk-pressure) for [GB-T11.04.01.T1 (#381)](https://github.com/CompleteTech-DiscordApps/guildboard/issues/381). All observations below are synthetic. They supply no operational thresholds and authorize no host action, cleanup or real communication. A tabletop result is not a completed drill.

## Decision table

Apply the evidence to admission and recovery as separate decisions. Missing or
uncertain evidence keeps the relevant restriction in place. A recovery check
can support an owner decision; it does not itself authorize reopening.

| Synthetic observations | Admission decision | Preserve | Recovery evidence before an owner may consider lifting restrictions |
| --- | --- | --- | --- |
| **inode exhaustion with free bytes**: reported free bytes coexist with exhausted inodes | Keep admission restricted under the approved controls. Free bytes do not resolve the reported inode condition. | Accepted state, receipts across retained lineages, required replay logs, pinned assets and audit evidence. | Fresh capacity observations show stable headroom for the affected resources; mount visibility is confirmed; SQL and asset integrity checks pass; receipt integrity is reconciled, including unknown outcomes. |
| **asset mount visibility lost**: the expected asset mount is not visible in the synthetic observation | Keep affected asset-dependent admission restricted. Preserve the asset references and manifests needed to establish scope; do not infer that data is absent or safe to recreate. | Accepted state, receipts across retained lineages, required replay logs, pinned assets or their protected references, and audit evidence. | Mount visibility is restored and verified; SQL and asset integrity checks pass; receipt integrity is reconciled; capacity observations show stable headroom. |
| **capacity recovering; receipt integrity unresolved**: capacity observations improve, but receipt reconciliation is incomplete or contradictory | Keep write admission restricted while the commit outcome or receipt set is uncertain. Improving capacity alone does not settle a receipt. | Accepted state, original operation identities and receipt evidence across retained lineages, required replay logs, pinned assets and audit evidence. | Receipt integrity is reconciled against durable state and lineage coverage; mount visibility is confirmed; SQL and asset integrity checks pass; capacity observations show stable headroom. |

Across all cases, preserve the original identity and preconditions for any
commit-unknown operation. Do not replay it under a new identity or infer
rollback from a timeout. Capacity pressure does not authorize receipt expiry or
physical purge. Any proposed reclaim or capacity change requires the applicable
owner-approved procedure outside this exercise.

## Recovery gate checks

| Check | Evidence required |
| --- | --- |
| `capacity_stable` | Fresh observations for affected resources show stable headroom under owner-approved criteria. No threshold is supplied by this exercise. |
| `mount_visibility` | The expected asset mount is visible and the affected asset scope is accounted for. |
| `sql_asset_integrity` | SQL state and referenced assets pass their applicable integrity checks. |
| `receipt_integrity` | Durable receipt evidence and lineage coverage are reconciled; unresolved or contradictory outcomes remain explicit. |

All four checks must be observed as passing before restrictions can be
considered for lifting. Missing and failed observations each hold the gate.
Run the exercise with one check at a time missing or failed: every such case
must keep restrictions. A passing table result only permits the responsible
owner to make a documented decision under approved operational controls.

## Blank handoff

Complete this record with synthetic references only. Leave unknown facts marked
unknown; a blank field does not imply a pass.

| Handoff field | Entry |
| --- | --- |
| Scenario and synthetic observation reference | |
| UTC exercise time and source revision | |
| Admission posture and evidence for the decision | |
| Materials preserved and custody/reference | |
| Recovery checks: pass, fail or unknown, with evidence references | |
| Unresolved facts and next decision needed | |
| Stop conditions currently active | |
| Next owner role and acknowledgment status | |

**Owner roles:** SRE/incident commander owns the decision record and handoff;
T10 owns host, service and mount observations; T4/T5 own durable state,
receipt, lineage and asset integrity analysis; T9 owns restricted security and
audit evidence custody when implicated; T12 QE observes and records the
exercise. These are role descriptions, not assigned people or an on-call rota.

**Unresolved facts to record:** affected scope; whether accepted state or
receipts are complete; commit-unknown identities and preconditions; asset
reference and mount status; SQL/asset integrity results; current capacity
evidence; approved admission and recovery criteria; and who can authorize the
next decision. Do not fill gaps with assumed measurements or thresholds.

**Stop conditions:** keep restrictions if any required observation is missing,
failed, stale or contradictory; if receipt integrity or commit outcome is
unresolved; if mount visibility or SQL/asset integrity is unproven; if capacity
headroom is not established under approved criteria; or if the decision owner
or required acknowledgment is unavailable. Escalate suspected data loss or
integrity failure under the approved incident path. Do not mark the exercise
complete or reopen admission from synthetic evidence.

This is a decision exercise only. It performs no operational commands,
deletion, cleanup, mount changes, receipt changes, notifications or service
actions. Actual observations, approved thresholds, named owners and an
authorized rehearsal remain open with the responsible SRE, T10, T4/T5, T9 and
T12 owners and maintainer.
