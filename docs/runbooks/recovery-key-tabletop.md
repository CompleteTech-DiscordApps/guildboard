# Off-host recovery access: paper tabletop

This is a paper exercise using synthetic observations only. It models loss of
the source host while an off-host backup copy is reported to exist. It does not
provision access, contact a custodian, handle key material, open artifacts, or
restore data. Role names and references below are fictional and do not identify
people, systems, providers, accounts, or actual key material. A paper pass is
not evidence that any real backup is accessible or recoverable.

The exercise follows T11's [independent backup and restore requirements](../specifications/GB-T11-S1-sre-operations-contract.md#independent-backup-and-restore-acceptance): choose the
latest verified generation eligible for the affected lineage and pre-fault
range; keep backup/recovery authority distinct from serving credentials; prove
destination isolation before opening anything; verify key recovery and artifact
integrity; and keep the destination isolated when required evidence is missing.
An older eligible generation may be considered when the latest attempt is
incomplete or ineligible. The generation's cut, lineage and recovery-point
evidence travel with the selection.

## Roles and synthetic references

| Fictional role | Exercise responsibility |
| --- | --- |
| **Relay** | Facilitates injects and records declaration and elapsed time. |
| **North** | Owns the simulated recovery decision and records each hold or progression. |
| **Quartz** | Presents generation, lineage, cut, replay-range and integrity observations. |
| **Harbor** | Presents separate recovery-authority and key-access outcomes. |
| **Slate** | Presents destination-isolation and artifact-readability observations. |
| **Mica** | Observes ordering, records gaps and checks the decision table. |

Fictional references are `INC-4Q`, `GEN-8M`, `GEN-2R`, `LIN-6C`, `CUT-3P`,
`AUTH-5D`, `KREF-9V`, `DEST-1H`, and `WAIT-7N`. They are labels, not secrets,
key bytes, access codes, credentials or claims about real resources.

## Ordered stages

The decision owner advances only when the current stage's prerequisites are
observed. A later observation cannot repair a skipped earlier gate. “Proceed”
means proceed to the next paper gate; it never authorizes a real operation.

| Order | Stage | Required decision |
| --- | --- | --- |
| 1 | **Generation.** Relay declares `INC-4Q`; Quartz lists attempts. `GEN-8M` is the latest attempt but incomplete. `GEN-2R` is the latest verified generation eligible for `LIN-6C` and the stated pre-fault range, with `CUT-3P`, required replay interval, manifest status and asset references recorded. | North selects `GEN-2R` and its cut, and records why `GEN-8M` is ineligible. If no eligible verified generation exists, hold recovery. A job completion claim alone cannot qualify a generation. |
| 2 | **Authority.** Harbor presents `AUTH-5D` as separately scoped recovery authority, distinct from serving credentials; simulated issuer, scope, expiry and intended destination evidence are recorded. | North requires independent recovery authority before key access. Missing, mismatched, stale or unverified authority means deny and hold, with no destination writes. |
| 3 | **Key outcome.** Harbor reports denied access to `KREF-9V`, then reports that the reference is obsolete. | North records denial and obsolescence as failed key-access outcomes. Do not infer recoverability from off-host copy presence, retry through serving authority, or open artifacts. Keep the destination untouched and RTO running. |
| 4 | **Custodian wait.** Harbor reports the designated fictional custodian unavailable. Relay records wait start under `WAIT-7N`; a later inject supplies a documented wait end and verified access outcome under the same authorized recovery scope. | North keeps the gate held during the wait. Afterward require a fresh verified outcome bound to the selected generation and scope. The wait counts toward RTO. If access remains unavailable, remain blocked. |
| 5 | **Isolation.** Slate presents a simulated `DEST-1H` preflight: target identity, actual read/write isolation, distinct scoped recovery access and no production routing are independently evidenced. An isolation marker is present inside the target and independent guard markers are unchanged. | North requires every isolation observation before artifacts are opened. A label or claimed flag alone is insufficient. Missing or failed isolation means deny, zero destination writes and hold. |
| 6 | **Readable artifacts.** With eligible generation, authority, verified key-access outcome and isolation all established, Slate reports simulated manifest authenticity, readable artifact inventory, required replay continuity, cut/lineage match and asset availability. | North may record “preflight evidence complete; restoration remains a separate blocked task.” The tabletop does not perform restore, deletion reconciliation, audit verification, service verification or cutover. |

## Scenario decision table

These scenario IDs are used by the executable local checks. They describe
fictional cards and expected decisions, not actual operations.

| Scenario | Inject and observations | Expected decision |
| --- | --- | --- |
| `normal` | `GEN-2R` is verified and eligible; `GEN-8M` is incomplete; `AUTH-5D` is current and separate; key access is verified for the chosen generation; `DEST-1H` isolation and artifact-readability observations pass. | Pass the tabletop's ordered preflight gates; mark restoration and serving blocked. |
| `denied` | Access to `KREF-9V` is denied under `AUTH-5D`. | Record denial; no artifact open and zero destination writes; hold. |
| `obsolete` | `KREF-9V` is reported obsolete for `GEN-2R`. | Treat key access as unavailable. Do not substitute an unverified reference or serving credential; hold. |
| `custodian_unavailable` | Harbor cannot obtain an answer from the designated fictional custodian. | Record the wait under `WAIT-7N`; keep destination closed and clock running; hold. |
| `wait_recovered` | Documented wait ends; Harbor presents a verified access outcome bound to `GEN-2R`, `LIN-6C` and `CUT-3P`. | Re-evaluate authority, isolation and artifact gates in order. Only key-access hold clears, and only if all other prerequisites remain current and verified. |

## Clock and blocked work

Relay starts the synthetic RTO timeline at declaration `INC-4Q`. The clock
continues through denied access, custodian lookup, documented wait, authority
checks, key recovery, artifact checks, restoration and service verification.
Do not pause it for operator delay or because a gate is blocked. For an actual
trial, T11 measures declaration through access/key recovery, restore and service
verification on approved client paths, including operator waits, and records
clock provenance. This exercise has no actual elapsed-time evidence and cannot
establish RTO or RPO. Candidate 15-minute RPO and 4-hour RTO remain unproven
hypotheses.

The following remain blocked after the exercise: owner-approved recovery
authority and custody arrangements; real off-host generation and key
accessibility; evidence from a fresh isolated destination; actual restore,
integrity, deletion and audit checks; service-path verification; measured RPO
and RTO; and the open native prerequisites `#377`, `#186`, and `#190` recorded
for `GB-T11.03.02.V1`.
Record these as follow-up requirements, not completed actions or approvals.

## Observer record

- Synthetic fixture and source revision: __________
- Relay, North, Quartz, Harbor, Slate and Mica present (fictional exercise roles): __________
- Declaration and elapsed-time observations, including wait: __________
- Selected generation, lineage, cut and reason: __________
- Authority/key outcome and evidence reference: __________
- Destination isolation observations and denied-write outcome: __________
- Gate decisions in order, gaps and remaining blocked work: __________
- Environment untouched; no accounts, credentials, key material or restoration used: __________
