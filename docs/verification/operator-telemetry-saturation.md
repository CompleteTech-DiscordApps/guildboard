# Edits continue while the operational log reporter fills

An editor has a durable receipt. The reporter just returned `saturated`.
The sink catches up and the queue empties. **Keep the observation gap on the
timeline.** Check edits through independent evidence. Never resend an edit
to recreate a missing log.

This paper exercise supports GB-T11.04.01.T1 (#381) using the internal
reporter from GB-T11.01.01.T1 (#360). The facilitator reveals one window
at a time. Have the SRE incident commander decide what was lost, whether
users are affected and what would change that decision. T12 records the
answer before revealing the next window. All times, records, approvals and
actions are synthetic. No collection, service changes or contact with
operators are part of the exercise.

## Read the reporter

Use [`createOperationalLogReporter`](../../apps/api/src/operational-log-reporter.ts)
and the [T11 log guide](t11-operational-logs.md#internal-injected-reporter).
The reporter builds immutable records inside its own boundary. The letters
below mark positions on paper only. They never enter a log or a metric.
Each letter represents a valid API success observation except D, a
persistence `commit_unknown` submitted through `reportError`. These describe
what a producer observed at one step of a journey. This exercise uses the
internal reporter directly. The [telemetry facade](t11-telemetry-wiring.md)
reserves flush and close for shutdown. Do not initiate shutdown to test a
live queue.

- Main and Fresh each have capacity 2 and `counterLimit` 9. Small is a
  separate arithmetic exercise with capacity 1 and `counterLimit` 2.
  Counts accumulate within each instance. Never subtract across runs.
- Take a new `snapshot()` after each turn. The sink returns a promise and
  waits without blocking the event loop. `pending` includes the single
  active call. Waiting records equal `pending - inFlight`.
- A **settle** row releases the named call successfully and lets the next
  waiting call start. “Settled” describes the fixture. A **pair** submits
  both observations, waits for both calls to settle in order, then flushes.
  A flush with D still held exhausts its budget. All other flushes here
  start idle.

| Run | Action | Result | pending | inFlight | accepting | rejected | saturated | lost | delivered | countsCapped | coverage |
| --- | --- | --- | ---: | ---: | --- | ---: | ---: | ---: | ---: | --- | --- |
| Main | report A | queued | 1 | 1 | true | 0 | 0 | 0 | 0 | false | no_loss_observed |
| Main | report B | queued | 2 | 1 | true | 0 | 0 | 0 | 0 | false | no_loss_observed |
| Main | report C | saturated | 2 | 1 | true | 0 | 1 | 1 | 0 | false | unknown |
| Main | settle A | settled | 1 | 1 | true | 0 | 1 | 1 | 1 | false | unknown |
| Main | settle B | settled | 0 | 0 | true | 0 | 1 | 1 | 2 | false | unknown |
| Main | flush | drained | 0 | 0 | true | 0 | 1 | 1 | 2 | false | unknown |
| Main | reportError D | queued | 1 | 1 | true | 0 | 1 | 1 | 2 | false | unknown |
| Main | report E | queued | 2 | 1 | true | 0 | 1 | 1 | 2 | false | unknown |
| Main | flush | deadline_elapsed | 1 | 1 | false | 0 | 1 | 3 | 2 | false | unknown |
| Main | report F | closed | 1 | 1 | false | 1 | 1 | 4 | 2 | false | unknown |
| Main | settle D | settled | 0 | 0 | false | 1 | 1 | 4 | 2 | false | unknown |
| Small | report M | queued | 1 | 1 | true | 0 | 0 | 0 | 0 | false | no_loss_observed |
| Small | report N | saturated | 1 | 1 | true | 0 | 1 | 1 | 0 | false | unknown |
| Small | report O | saturated | 1 | 1 | true | 0 | 2 | 2 | 0 | false | unknown |
| Small | report P | saturated | 1 | 1 | true | 0 | 2 | 2 | 0 | true | unknown |
| Small | settle M | settled | 0 | 0 | true | 0 | 2 | 2 | 1 | true | unknown |
| Small | flush | drained | 0 | 0 | true | 0 | 2 | 2 | 1 | true | unknown |
| Fresh | pair GH | drained | 0 | 0 | true | 0 | 0 | 0 | 2 | false | no_loss_observed |
| Fresh | pair IJ | drained | 0 | 0 | true | 0 | 0 | 0 | 4 | false | no_loss_observed |
| Fresh | pair KL | drained | 0 | 0 | true | 0 | 0 | 0 | 6 | false | no_loss_observed |

### W1 · The blocked sink

A occupies one slot and B waits. C cannot enter the reporter. Its edit
proceeds independently. Count C once in both `saturated` and `lost`, with
no increase in `rejected` and no eviction.
When A finally resolves, only B starts. Both calls resolve before the
flush. `drained` leaves admission open. Any loss makes coverage permanently
`unknown` for this instance.
A resolved sink call increments `delivered` without proving protected
retention. A sink throw or rejection would count as loss even if the
queue subsequently drained.

### W2 · The flush deadline

D ignores abort and E waits. On `deadline_elapsed` Main seals admission
permanently, discards E, marks D lost once and signals abort. Its loss
total is now 1 + 2 = 3. Preserve the immutable flush observation. D still
occupies one slot, with no retry or overlapping replacement. F arrives
after sealing and adds one rejection and one loss without reaching the
sink. Concurrent flushes share the first budget and signal. Cancellation
would stop the reporter with `interrupted`. A synchronous stall can delay
timer dispatch. A later `flush` or `close` returns the same completion.
Use a new snapshot to see subsequent changes.

### W3 · Late success and a new observation window

After W2's evidence deadline, the sink call for D resolves. A new
snapshot shows zero pending. The original flush result stays frozen. The late settlement adds
neither a delivery nor another loss. Main remains sealed with four lost
and two delivered out of six attempts. Fresh represents a separate producer
run after the old call settles. Its `no_loss_observed` means only that
Fresh has seen no local loss. It cannot repair Main or establish end-to-end
coverage for GH.

### Counter check for the incoming shift

Small holds M while N, O and P arrive. O takes both counters exactly to
the limit. P attempts to exceed it, setting the sticky `countsCapped` flag.
The input history proves three refused submissions but only one attempt
to increment each counter beyond its limit. Treat clamped values as lower
bounds. A flat counter can hide more losses.
Capacity limits retained work. Counter limits bound the numbers displayed.

These are the final component/outcome rows. Sum only comparable, uncapped
counts and account separately for unclassified loss. F was refused before
classification. Invalid records also add rejection and loss without a row.
Failed correlation issuance adds loss only. The totals count local attempts,
including retries, and cannot supply a count of distinct edits.

| Class run | Component/outcome | rejected | saturated | lost | delivered |
| --- | --- | ---: | ---: | ---: | ---: |
| Main | api/success | 0 | 1 | 2 | 2 |
| Main | persistence/commit_unknown | 0 | 0 | 1 | 0 |
| Small | api/success | 0 | 2 | 2 | 1 |
| Fresh | api/success | 0 | 0 | 0 | 6 |

## Decide at the independent evidence deadline

Apply [GB-T11.S1](../specifications/GB-T11-S1-sre-operations-contract.md#indicators-and-alert-evaluation)
and [ADR 0302](../adr/0302-observability-backup-and-recovery.md). Assume a
single deployment, build, profile and collaborative edit cohort. Use
half-open five-minute UTC windows on one day. An independent evaluator outside
the source failure domain finalizes each window once in schedule order,
30 seconds after its end in this exercise. **Expected** lists the
independently established first-attempt observations. **Retained** lists
authenticated evidence available by that deadline, including duplicates.
A question mark means evidence unavailable. G, F and M in **Probes** mean
good, failed and missing minutes on a separate schedule.

| Window | Start UTC | Expected | Retained | Probes | Bad | Coverage | Decision |
| --- | --- | --- | --- | --- | ---: | --- | --- |
| W1 | 14:00 | ABC | AB | GGGGG | 0 | incomplete | watch |
| W2 | 14:05 | DEF | ? | GGGFM | 2 | incomplete | open |
| W3 | 14:10 | GH | GG | FGGGG | 1 | incomplete | hold |
| W4 | 14:15 | IJ | IJ | GGGGG | 0 | complete | hold |
| W5 | 14:20 | KL | KL | GGGGG | 0 | complete | clear |

1. **W1 and W2.** Record the first gap and preserve the last trustworthy
   baseline. Two consecutive incomplete windows for this scope open a
   separate telemetry coverage incident at 14:10:30. Missing evidence is
   sufficient even during a source outage. A complete intervening window
   would reset the gap streak. Deduplicate by rule, deployment, profile,
   journey and cohort. Keep the earliest trigger and all observations.
2. **W3.** The two retained entries both describe G. H is missing even
   though the totals agree, both sink calls resolved and the queue is
   empty. Keep the incident open. Late evidence for D and duplicate
   evidence for G cannot fill a finalized gap or count toward recovery.
3. **W4 and W5.** For the positive ending only, assume the approved
   exercise profile requires two consecutive fresh complete windows with
   at least two matches each, and supply all checks below. Only W5 allows
   the commander to clear coverage at 14:25:30. Withhold the W5 proof
   or substitute another cohort and the incident stays open. These
   example settings establish no operating threshold.

## Triage edits independently

- **Probe path.** Compare the independent synthetic HTTPS/WSS authorized
  open, write and read once per scheduled minute, even during maintenance
  or low traffic. Failed and missing minutes both count bad. W1's five
  successes cover only that path. The sequence at 14:08, 14:09 and 14:10
  crosses a window boundary and reaches the trial three-minute fast probe
  trigger. Start a separate outage investigation. T10 checks edge, host,
  readiness, resources and dependencies. Require the approved fresh run
  of successful minutes to clear that rule. Check admission depth, capacity
  and explicit service rejections separately before diagnosing overload.
  Never increase capacity or bypass safeguards just to silence the signal.
- **User path.** Keep ordinary authorization, admission and commit gates
  in force. The receipt for C and its fixed peer echo both arrived on time
  despite the dropped log. In W2, E has both confirmations, F has complete
  observation but misses its peer deadline, and D lacks delivery evidence.
  For three independently known eligible edits that gives one good, one
  bad and one unknown. Bound success from 1/3 to 2/3. Keep unknown
  eligibility separate and exclude explicit authorization denials. A zero
  denominator has no rate. This sample cannot support a rate page or pass
  acceptance. The trial fast journey rule requires two consecutive complete
  five-minute windows with at least 20 eligible journeys and strictly more
  than 5% known bad in each. Use the first submission's UTC window and
  original one-second trial deadline on the sender's monotonic clock.
  Keep the first eligible synchronized authorized peer by server join
  order fixed across retries and disconnects.
- **Commit path.** D times out during commit. T4/T5 preserve the original
  verified installation, guild, board, lineage, actor, operation identity,
  semantic digest and preconditions privately. Follow the
  [receipt and release rules](../architecture.md#writes-moderation-and-recovery).
  Require current session, membership and scoped read authority before
  receipt or digest lookup in the verified serving inventory. Recheck with
  trusted time at serialized release. A matching released receipt establishes
  historical acceptance even after write access lapses. It cannot prove
  timely sender or peer delivery. For a retired lineage, rejoin and validate
  the current state before reporting a save.
- **Denial or gap.** If read authority fails before lookup, perform no
  lookup. Revocation before release suppresses any protected result.
  Denial, changed digest, unavailable evidence or a miss across a recovery
  gap leave D unresolved. Keep it pending. Never replay, mint a new identity,
  produce a revision or broadcast to reconcile it. Telemetry cannot grant
  access, acknowledge a write or cause rollback. Preserve accepted work.
  Escalate suspected data loss or integrity failure immediately and fence
  affected writes when safety is uncertain. Declare a separate service
  incident for sustained impact.

## Redacted shift handoff after W3

> Outgoing SRE to incoming commander · restricted exercise record R1.
> Collaborative edit coverage incomplete since 14:00 UTC. Declared
> 14:10:30. Four local observations lost, one commit still uncertain.
> Empty queues, duplicate retention evidence and a separate probe trigger
> at 14:10. User impact under investigation. No replay or rollback.
> Hold promotion. Preserve normal write safeguards and the original gaps.
> T10 and Observability check sink and collector continuity. T4/T5 own
> receipt reconciliation. T12 verifies the next two windows. Review by
> 14:25:30 UTC or sooner on deterioration.

Follow the [runbook](../runbooks/README.md#outage-triage-and-handoff).
Record incoming readback and acknowledgment time. Until acknowledged,
outgoing SRE retains ownership and escalates to the approved alternate.
Communications needs audience, channel and content approval before any
update. Route suspected disclosure or credential compromise immediately
to T9 through the [private process](../../SECURITY.md). Keep operational
logs separate from moderation audit in both sink and access role. Require
approved least privilege, logged access, retention, correlation bounds,
sampling and export controls before collection. Exclude identifiers,
correlation values, digests, raw errors, credentials, URLs and board content
from handoffs.

## Evidence required to clear coverage

- Verify an enabled, independently approved rule and source. Match deployment,
  profile, journey and cohort to the incident and bind authenticated evidence
  to each producer run and exact window. Check freshness at evaluation,
  alignment, duration, consecutive count and volume after the last breach.
  Invalid or missing configuration gives names-only diagnostics, unknown
  coverage and no verdict, page or clearance from that evaluator.
- Reconcile every expected observation one-to-one against protected retention
  by deadline. Check loss signals, counter caps, producer continuity, retries,
  duplicates and missing inputs. Require logged, authorized reads and
  independent evidence that no downstream drops went unaccounted for.
  Require positive evidence even for an empty window.
  For affected metrics also match sealed snapshots and status to the expected
  producers, updates and scrapes. Keep affected verdicts unknown on gaps.
- Verify each other alert against its own recovery rule. Retain the UTC
  timeline, exact build and environment, approved profile, restricted
  evidence references, expected and observed decisions, reviewer, defects,
  loss boundary or explicitly owned uncertainty and next action. SRE records
  the disposition. Clearing coverage alone cannot resolve D or prove service
  recovery.

Run `python3 -I -B tests/verification/test_operator_telemetry_saturation.py -v`
from the repository root for offline arithmetic and decision checks.
GB-T11.04.01.V1 (#382) still requires approved owners and routes, independent
staged rehearsal and dated Discord and GoDaddy evidence.
