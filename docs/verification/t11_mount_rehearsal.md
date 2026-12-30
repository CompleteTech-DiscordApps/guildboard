# Missing or mismatched persistent volume: offline tabletop

This paper exercise covers a service restart when required persistent storage
is missing or appears to be from the wrong generation. It follows the
[GoDaddy operations guide](../godaddy-operations-guide.md#private-state-planned)
and the distinct restart, document restore, and disaster recovery boundaries in
the [T5 persistence and recovery contract](../specifications/GB-T5-S1-persistence-recovery-contract.md#5-distinct-recovery-boundaries).
All observations and decisions are synthetic. This is not an operational
procedure, a mount recipe, or evidence of a successful remount or recovery.

## Exercise rules

The facilitator supplies one case at a time. Participants state the decision
and the evidence that supports it. Keep the service fenced from traffic and
prevent fresh initialization while the storage identity, generation, contents,
ownership, and recovery evidence are uncertain. Preserve the suspect state for
independent examination: do not initialize, overwrite, clean, or treat an empty
asset root as proof that the intended volume is empty. A healthy process says
nothing about whether it opened the authoritative volume.

Do not infer any host path, mount command, device, provider behavior, or real
operator authority from this exercise. The operator and storage owner must use
their separately approved environment-specific procedure. T5 verifies
persistence and lineage evidence; T10 supplies deployment and mount identity
observations; SRE owns the simulated traffic gate. Roles here do not appoint
people or grant authority.

## Decision table

| Synthetic observation | Decision | Required next evidence |
| --- | --- | --- |
| Required volume is absent, or the asset root is unexpectedly empty | Hold restart and traffic; block fresh initialization. Preserve the suspect state. | T10 independently establishes the expected storage identity and generation; T5 checks SQL, asset inventory, and recovery evidence. |
| Process is healthy, but observed storage identity or generation differs from the expected serving state | Hold traffic. Process health does not override the mismatch. Preserve both the process observations and suspect storage for comparison. | Independent identity and generation evidence tied to the intended environment, plus T5 state and asset evidence. |
| Storage is present but ownership is unresolved | Hold restart and traffic; make no ownership or permission changes as part of this exercise. | Named authorized storage owner verifies ownership and the approved access state; T10 records the evidence. |
| Independent inventories conflict about storage identity, generation, SQL state, asset contents, or recovery cut | Hold restart and traffic; do not select the convenient inventory or combine incompatible evidence. | T5 and T10 reconcile provenance and scope independently. Unresolved contradictions remain a hold. |
| Expected identity and generation are independently corroborated; state and asset evidence agree; ownership and recovery prerequisites pass | A correctly remounted candidate may proceed to isolated readiness checks with traffic still fenced. | T5 validates schema/integrity, persisted state, receipts and asset correspondence for ordinary restart. SRE records the observed checks and explicit authorization. |
| Readiness, integrity, or authorization checks are absent or fail after a candidate remount | Keep traffic fenced; preserve evidence and follow the approved repair or recovery decision path. | Resolve the failed check and repeat the relevant independent verification. Do not infer that restart alone repairs state. |

The last row is only eligibility to consider resuming. Resumption requires an
explicit readiness decision by the authorized operator and a separately
recorded authorization to admit traffic. Required checks include correct
storage identity and generation, verified SQL and asset state, service
readiness, current authorization behavior, and monitoring. Missing or
contradictory evidence keeps traffic fenced. If evidence shows a disaster
restore or a board document restore rather than an ordinary process restart,
follow that separate T5 boundary; do not treat it as reopening the old
generation.

## Observer record

- Synthetic case and supplied observations:
- Expected gate and decision:
- Independent identity, generation, inventory, and recovery evidence supplied:
- Missing or conflicting evidence:
- Readiness evidence and explicit traffic authorization:
- Outcome: pass / fail / blocked, with reason:

## Evidence and limits

The matching unittest uses only synthetic observations and a pure decision
function. It checks the table's hold conditions, including a healthy process on
the wrong volume, unresolved ownership, conflicting inventories, and missing
readiness or authorization. It does not mount storage, inspect a real asset
root, initialize state, contact a service, or establish a recovery result.

No real GoDaddy host, database, service, or device was available for this
exercise. T10 and the approved storage owner still need to verify actual volume
identity, generation, ownership, and restart behavior in an authorized
environment. T5 and SRE still need independent recovery evidence and any
authorized isolated restore. Hosted CI, independent review, real-platform
verification, and operational acceptance remain open.
