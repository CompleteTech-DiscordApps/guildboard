# Scheduled backup overrun: provisional offline tabletop

This is a synthetic decision exercise for **GB-T11.04.01.T1**. It performs no
backup, restore, notification, or host action. The times, profile names, job
identities, finish deadlines, and maximum point age below are exercise inputs;
they are not approved production settings. Use only values supplied by the
authorized incident record. If the approved deadline, freshness bound, or
expected job identity is unavailable, record the decision as blocked and leave
the active investigation open. Do not infer a schedule or change scheduler
settings in this exercise.

The exercise follows the [T11 operations contract](../specifications/GB-T11-S1-sre-operations-contract.md#independent-backup-and-restore-acceptance)
and the [existing isolated backup and restore runbook](README.md#back-up-and-restore-in-isolation).
Job completion, verification, recovery-point age, integrity, and restore
qualification are separate observations. A copied artifact is not a verified
recovery point. A fresh prior point does not make a late or missing expected job
pass. A late verification does not rewrite the time a job completed.

## Walkthrough

### Two reports overlap at a successor's due time

At `2026-12-29T00:00:00Z`, synthetic `job-prior-2350` is still reported running
as its successor becomes due. Its supplied finish deadline is
`2026-12-29T00:05:00Z`. At `00:06Z`, there is still no completion or verified
receipt for that expected job. The prior verified point from `23:40Z` is only
26 minutes old against this exercise's 30-minute bound. Record
`INVESTIGATE_MISSED_FINISH_DEADLINE`: point freshness does not excuse the
missing expected job receipt.

The overlapping `job-successor-0000` report says its copy completed at `00:04Z`,
but independent verification is pending at `00:06Z`. Keep the copy and
verification observations distinct. Because the expected job has no verified
receipt by its `00:05Z` deadline, record
`INVESTIGATE_MISSING_VERIFIED_RECEIPT`, even though the previous verified point
is still 26 minutes old. Do not combine the two job reports or let one job's
state satisfy the other's expected identity.

### Separate stale-point and integrity branches

`job-stale-0000` completes by its deadline and has a verified point, but that
point is 32 minutes old at observation against the synthetic 30-minute maximum.
Record `INVESTIGATE_STALE_POINT`; this is a freshness breach even though job
completion was timely.

`job-integrity-0000` has a current identity and apparently timely timestamps,
but its integrity check failed. Record `ESCALATE_INTEGRITY` immediately and
keep restore blocked. A fresh timestamp, a successful copy status, or a prior
verified point cannot override integrity failure.

### Delayed evidence belongs to a previous deployment

Evidence received for `deploy-blue/profile-v1` cannot verify the expected
`deploy-green/profile-v2` job. Preserve the delayed evidence with its original
identity and ask T10 and T4/T5 to reconcile its deployment, profile, job, and
cut. Mark it inapplicable to the current expected job. Since the current
synthetic finish deadline has passed without a matching verified receipt, keep
or open the current missing-receipt investigation. Do not clear it with a
previous deployment's result.

### What can qualify as recovery evidence

For this exercise, `job-recovery-0000` is an eligible example only because its
identity matches the expected job, deployment, and profile; completion is no
later than the supplied finish deadline; its point is independently verified,
not after completion, and within the supplied maximum age at observation; and
integrity is intact. Operational qualification also requires the contract's
matching recoverable SQL cut, required replay, assets, keys, and off-host
availability. For an integrity, isolation, or acknowledged-loss incident, the
contract additionally requires responder acknowledgement and an isolated,
independently verified rehearsal with a recorded loss disposition. A qualifying
point is evidence for the recovery decision; it does not by itself close the
incident.

## Synthetic case matrix

All times are UTC on 2026-12-28/29. `—` means that no such observation exists.
The previous verified point column is context only and never substitutes for
the current expected job's verified point.

<!-- synthetic-cases:start -->
| case | expected job | expected deployment | expected profile | evidence job | evidence deployment | evidence profile | finish deadline UTC | last breach UTC | completion UTC | verified point UTC | previous verified point UTC | observed UTC | maximum point age minutes | copy state | verification | integrity | expected disposition |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | ---: | --- | --- | --- | --- |
| overlapping-prior-job | job-prior-2350 | deploy-blue | profile-v1 | job-prior-2350 | deploy-blue | profile-v1 | 2026-12-29T00:05:00Z | 2026-12-29T00:02:00Z | — | — | 2026-12-28T23:40:00Z | 2026-12-29T00:06:00Z | 30 | running | pending | unknown | INVESTIGATE_MISSED_FINISH_DEADLINE |
| successor-copy-verification-pending | job-successor-0000 | deploy-blue | profile-v1 | job-successor-0000 | deploy-blue | profile-v1 | 2026-12-29T00:05:00Z | 2026-12-29T00:02:00Z | 2026-12-29T00:04:00Z | — | 2026-12-28T23:40:00Z | 2026-12-29T00:06:00Z | 30 | copied | pending | unknown | INVESTIGATE_MISSING_VERIFIED_RECEIPT |
| stale-verified-point | job-stale-0000 | deploy-blue | profile-v1 | job-stale-0000 | deploy-blue | profile-v1 | 2026-12-29T00:05:00Z | 2026-12-29T00:02:00Z | 2026-12-29T00:04:00Z | 2026-12-28T23:34:00Z | — | 2026-12-29T00:06:00Z | 30 | copied | verified | intact | INVESTIGATE_STALE_POINT |
| integrity-failure | job-integrity-0000 | deploy-blue | profile-v1 | job-integrity-0000 | deploy-blue | profile-v1 | 2026-12-29T00:05:00Z | 2026-12-29T00:02:00Z | 2026-12-29T00:04:00Z | 2026-12-29T00:03:00Z | — | 2026-12-29T00:06:00Z | 30 | copied | verified | failed | ESCALATE_INTEGRITY |
| delayed-prior-deployment-evidence | job-current-0000 | deploy-green | profile-v2 | job-current-0000 | deploy-blue | profile-v1 | 2026-12-29T00:05:00Z | 2026-12-29T00:02:00Z | 2026-12-29T00:04:00Z | 2026-12-29T00:03:00Z | — | 2026-12-29T00:06:00Z | 30 | copied | verified | intact | INAPPLICABLE_PRIOR_DEPLOYMENT; INVESTIGATE_MISSING_VERIFIED_RECEIPT |
| eligible-recovery-evidence | job-recovery-0000 | deploy-blue | profile-v1 | job-recovery-0000 | deploy-blue | profile-v1 | 2026-12-29T00:05:00Z | 2026-12-29T00:02:00Z | 2026-12-29T00:05:00Z | 2026-12-29T00:03:00Z | — | 2026-12-29T00:06:00Z | 30 | copied | verified | intact | RECOVERY_EVIDENCE_QUALIFIES |
<!-- synthetic-cases:end -->

## Incident lead worksheet

Use one row per expected job and preserve separate rows for overlapping attempts.
These role labels describe responsibilities; they do not appoint a person or
authorize contact.

| Record | Incident lead entry |
| --- | --- |
| Declaration and observation | UTC declaration, evidence observation time, source reference, and whether the deadline/age policy was supplied and approved. |
| Expected identity | Exact expected job, deployment, profile, applicable schedule slot, and approved finish deadline. |
| Attempt reports | Every attempt/generation identity, start/completion time, latest outcome, overlap relationship, and verification state. Keep attempts independently ordered. |
| Recovery point | Exact verified point time, source job/deployment/profile binding, age at observation, database cut, replay range, assets, keys, integrity status, and off-host availability. Mark absent or unverified fields unknown. |
| Branch disposition | Missed/late finish, missing verification, stale point, identity mismatch, integrity failure, or eligible recovery evidence. State which investigations remain open. |
| Reconciliation owner | SRE incident lead assigns T4/T5 for job/chain/cut/assets and loss reconciliation; T10 for deployment and platform evidence; T9 for security-sensitive or integrity escalation; T12 for evidence qualification. Record the assigned owner and acknowledgement as pending until actually observed. |
| Recovery decision | Identify the exact qualifying point and contract gates, or record blocked/undetermined and the missing evidence. Integrity or acknowledged-loss cases also require isolated rehearsal and a loss disposition. |
| Handoff and communications | Timeline, actions, next decision, recipient and acknowledgement. Audience/channel/content approval stays pending until an authorized communications owner supplies it; no message is sent by this tabletop. |

If the expected identity, deadline, maximum point age, evidence binding, or
required integrity/cut evidence is missing, keep the corresponding question
open. The [T11 backup inventory reference](../verification/t11-backup-inventory.md)
can help identify the expected synthetic inventory fields; it is not proof of a
live backup. The [runbook handoff and tabletop plan](README.md#synthetic-tabletop-evidence-plan)
describes the separate observer record. Actual named rota, notification routes,
approved thresholds, authorized rehearsal scope, and production recovery remain
open under the [T11 incident handoff contract](../specifications/GB-T11-S1-sre-operations-contract.md#incident-roles-and-handoffs).

## Evidence status

This document and its unittest are an offline synthetic tabletop only. No backup
or restore command was run, no scheduler was configured, and no operator,
communications channel, host, or production system was contacted. The #381
maintainer claim scopes this as provisional runbook work; actual operational
ownership, approved communication paths, authorized rehearsal, independent
review, CI, and the native #382 rehearsal gate remain pending.
