# Operator restore handoff: paper rehearsal

This paper rehearsal follows the [GoDaddy operations guide's recovery and
rollback handoff](../godaddy-operations-guide.md#backups-recovery-and-rollback)
from an isolated restored target to a separate release decision. It links the
[offline backup inventory check](t11-backup-inventory.md) and
[offline recovery drill](t11-recovery-drill.md). Those materials describe
synthetic artifact and inventory checks; they do not establish that a real
backup was restored or that a service is ready.

All cases and evidence here are synthetic. Keep the old serving target and the
restored candidate separately identified in every record. The old target is
not proof of restored state; the restored candidate stays isolated unless a
separate authorized release decision is supported. This rehearsal supplies no
live commands, hosting observations, or recovery objectives.

## Decision boundary

For each case, record which target each observation belongs to, what evidence
is independently verified, what is missing, and which owner must resolve it.
A synthetic packet can help rehearse this handoff but cannot pass a real
release gate. Traffic remains held when required evidence is missing, stale,
contradictory, or tied to a different candidate or recovery cut.

| Scenario | Old target | Restored target | Remaining blockers | Responsible role | Recheck before traffic |
| --- | --- | --- | --- | --- | --- |
| Recovered database; asset verification missing | Keep identity and current fence recorded separately; its assets do not establish the restored candidate's asset state. | Keep isolated and unrouted; restored database evidence is incomplete without asset verification. | Independently verified asset inventory and exact-cut correspondence are missing. | T5/Data and Recovery supply asset evidence; T11/SRE records the blocked verdict. | Recheck candidate identity and cut, complete asset inventory and hashes, referenced asset reachability, database and board hashes, and unchanged independent guards after isolated checks. The [inventory check](t11-backup-inventory.md) alone does not prove semantic recovery or correspondence. |
| Service binary is stale | Keep the old target distinct and apply its separately recorded traffic/write fence; it cannot substitute for validating the candidate. | Do not route with an artifact whose digest or compatibility is not the approved candidate. | Approved immutable artifact, digest, source revision, schema compatibility, and rollback compatibility are not established. | Release and Deployment owners establish the artifact; T5/Data checks schema and cut compatibility. | Recheck artifact identity and digest, source revision, schema/migration compatibility, configuration and secret readiness, service readiness, and candidate/cut binding. Repeat affected isolated checks against the approved binary. |
| Independent reviewer unavailable | Keep its identity and state distinct; do not infer it was reviewed because it previously served. | Keep release decision pending; packet completeness cannot replace required review. | Fresh qualified independent review and any required hosted checks are unavailable. | Maintainer coordinates an authorized reviewer; T12/QE and relevant T5, T9, T10, and T11 owners retain evidence duties. | Confirm reviewer qualification and scope, exact reviewed revision, findings and dispositions, and required check status. Recheck that the review covers the candidate under consideration. |
| Complete synthetic evidence packet | Record old target identity and fence independently; packet evidence about the candidate says nothing about old-target retirement. | Record the synthetic candidate and exact cut; treat the packet as a rehearsal only, with no serving authorization. | Actual restore, target isolation, service behavior, authorized review, and release decision remain unproven. | T5/Data, T9/Security, T10/Platform, T11/SRE, T12/QE, Release, and the maintainer supply and assess actual evidence. | For an actual candidate, independently recheck artifact and cut identity, database and asset integrity, receipts and lineage, audit continuity and current authority, isolated canaries and exposure checks, unchanged guards, service version/readiness, prior-target write and protected-delivery retirement, and explicit release authorization. |

## Evidence packet record

Use this list as a paper handoff record. It does not assert that any item has
been supplied or verified:

- Old serving target identity and its current traffic/write fence:
- Restored candidate identity, recovery lineage, and exact cut:
- Database, asset, replay, and independent inventory evidence:
- Independent acknowledgment and recovered-receipt coverage:
- Audit continuity and current deletion, revocation, and policy evidence:
- Isolated canary, hash, exposure, and unchanged-guard results:
- Service artifact digest, source revision, and schema compatibility:
- Prior-target write and protected-delivery retirement evidence:
- Reviewer, exact reviewed revision, findings, and required check status:
- Remaining blockers, responsible roles, and rechecks:
- Authorized release decision and evidence reference (pending in this exercise):

## Status and limits

This document is an offline paper rehearsal, not an executed restore or
acceptance record. The linked inventory and recovery drill use synthetic data
and do not prove an operational backup, isolated database/assets, actual
service behavior, achieved recovery objectives, or traffic readiness. ADR 0302
is still marked proposed in this checkout; its unresolved dependencies and
runtime requirements remain open. The local issue materials do not contain a
maintainer claim for this rehearsal, so ownership and issue coordination also
remain pending. Actual execution, independent review, hosted checks, platform
verification, and acceptance remain pending with the responsible owners.
