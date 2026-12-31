# Operator tabletop for a telemetry producer restart

At 12:07 UTC the API telemetry producer restarts. The chart now shows zero
rejections, a short queue and faster operations. The outgoing operator wants
to lift an existing admission limit. **Keep the limit in place.** The chart
lost its baseline. Service impact and recovery are both unconfirmed.

This paper exercise supports GB-T11.04.01.T1 (#381) and GB-T11.01.02.T1
(#363). The facilitator reveals A through D, pauses for the shift change,
then reveals E through G. Have the incoming operator explain which numbers
they trust before reading the decisions. T12 records any disagreement or
missing evidence. All observations, times, sample floors and thresholds are
illustrative. No dashboard, notification or service action is involved.

## Evidence cards

Use one synthetic deployment, build and in-profile workload throughout.
Each row starts a closed five-minute UTC interval on the same day, excluding
its end. Assume independent collection receipts for the scheduled inputs
except for the faults shown. The columns are exercise notes, with no change
to the [v1 metric registry](t11-operational-metrics.md#registry).

- Runs and Rejects give start/end readings for a producer run and its
  cumulative count of API admission rejections due to saturation. This
  independent counter is supplied for the exercise. Recorder update
  rejections measure telemetry loss. Neither those nor a queue gauge can
  supply the admission counter.
- Depth and Capacity are paired API admission gauges in items. Bounds and
  Counts describe the successful `operation_latency` histogram for that
  interval. Counts include all observations at or below each bound in
  milliseconds. Total includes the overflow above the last bound.
- Probes give one independent external HTTPS/WSS synthetic open, write and
  read outcome per scheduled minute in order. G means good, F failed and
  M missing.

| Window | UTC start | Runs | Rejects | Depth | Capacity | Bounds ms | Counts | Total | Probes |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| A | 12:00 | a/a | 38/42 | 90 | 100 | 100/250 | 90/97 | 100 | GGGGG |
| B | 12:05 | a/b | 42/0 | 4 | 100 | 100/250 | 40/40 | 40 | GGFMG |
| C | 12:10 | b/b | 0/2 | 3 | missing | 100/250 | 99/100 | 100 | GGGGG |
| D | 12:15 | b/b | 2/2 | 5 | 100 | 150/400 | 100/100 | 100 | GGGGG |
| E | 12:20 | b/b | 2/2 | 6 | 100 | 100/250 | 98/99 | 99 | GGGGG |
| F | 12:25 | b/b | 2/2 | 8 | 100 | 100/250 | 95/99 | 100 | GGGGG |
| G | 12:30 | b/b | 2/2 | 6 | 100 | 100/250 | 194/199 | 200 | GGGGG |

## Decisions at each close

Apply [GB-T11.S1 indicators and alert evaluation](../specifications/GB-T11-S1-sre-operations-contract.md#indicators-and-alert-evaluation).
New rejects and load are individual diagnostic calculations. Coverage
refers to the combined pressure check, which requires all three inputs.
Here a comparable pair ends with the second of two adjacent complete
windows on the same basis with at least 100 successful operations **each**.
Test p95 at 100 ms and p99 at 250 ms separately in each qualifying window.

| Decision | New rejects | Load | Coverage | p95/p99 | Comparable pair | Bad minutes |
| --- | --- | --- | --- | --- | --- | --- |
| A | 4 | 90% | complete | over/over | no | 0 |
| B | unknown | 4% | gap | unknown | no | 2 |
| C | 2 | unknown | gap | unknown | no | 0 |
| D | 0 | 5% | gap | unknown | no | 0 |
| E | 0 | 6% | complete | too few | no | 0 |
| F | 0 | 8% | complete | within/within | no | 0 |
| G | 0 | 6% | complete | within/within | yes | 0 |

- **A to B.** A adds four rejections. B crosses a restart without a sealed
  final counter from run a. Subtracting 42 from zero, clamping the result
  or assuming zero during the gap would all hide possible rejections.
  Start a new baseline at the observed zero in b. The 4% snapshot describes
  one instant. B's surviving samples cannot establish a latency improvement.
- **C.** Two new rejections are observable even though depth fell. Divide
  depth by the same queue's contemporaneous positive capacity only. Missing,
  zero or stale capacity makes utilization unknown. Never carry A's value
  forward. B and C are consecutive incomplete windows for this scope. Open
  the separate coverage incident at C's evidence deadline under the trial
  rule. Keep affected pressure verdicts unknown through D.
- **D.** The series changed bounds. All 100 observations fit under 150 ms,
  but the count through 100 ms is unknown. The 400 ms bucket cannot supply
  the 250 ms count either. Reject the mismatched layout against the fixed
  profile. Do not pool buckets by index, interpolate or average percentiles.
- **E through G.** E restores the layout and has complete collection but
  misses the sample floor. F just meets both inclusive fractions. G has
  194/200 and 199/200 at the same bounds. F and G are the first comparable
  pair. They support the latency comparison and show no new saturation
  rejections. Exact percentiles, approved queue recovery depth and service
  recovery remain unestablished.

## Independent service checks

Count F and M as bad probe minutes, even during maintenance. B has two
consecutive bad minutes, below the illustrative three-minute fast trigger.
Preserve the missed slot and investigate the failure. Later successes cannot
replace it. Low request volume supplies no rate verdict. Continue probes
outside the producer's failure domain and check each journey independently.

- T7/T8 check supported launches through a usable board with required assets,
  separating cold and warm opens. Time standalone reconnect from disconnect
  to authorized resume with current state. It contributes no edit sample.
- For edits, use the first submission's window and original deadline across
  retries. Check sender receipt and, for collaborative edits, correlated
  observation by the original fixed authorized peer on the sender's
  monotonic clock. Server receipt availability alone cannot prove delivery.
  A missing peer echo after the deadline with complete observation is bad.
  Missing observation coverage leaves the outcome unknown.
- Keep good, bad and eligible unknowns in the eligible total. Report unknown
  eligibility separately and exclude explicit authorization denials.
  With gaps, bound success between good/eligible and (good + eligible
  unknown)/eligible. A zero denominator has no rate. No incomplete window
  can pass acceptance. Only use evidence independent of the failed path.

## Shift handoff at 12:20 UTC

Follow [outage triage and handoff](../runbooks/README.md#outage-triage-and-handoff)
and the [incident roles](../specifications/GB-T11-S1-sre-operations-contract.md#incident-roles-and-handoffs).

> Outgoing SRE to incoming incident commander, restricted exercise record
> R1. First pressure evidence A, restart 12:07, coverage incident declared
> after C. Admission remains limited and rollout held. B's final counter,
> C's capacity and D's original bucket counts remain unavailable. Two bad
> probe minutes, impact unknown, no verified loss assessment. Keep the
> original timeline and active alerts. Review after G at 12:35 plus the
> collection deadline, sooner on deterioration.

- Incoming SRE reads back the gaps, gates and next decision. Record receipt
  and UTC time. If unacknowledged, outgoing SRE retains ownership and
  escalates to the approved alternate. Declare a separate service incident
  for sustained impact. Escalate suspected data loss immediately to SRE and
  T4/T5, and suspected exposure to T9 via the [private route](../../SECURITY.md).
- T10 checks restart history, readiness, edge and collector continuity.
  Observability verifies producer runs, capacity source and bucket profile.
  T4/T5 reconcile uncertain commits by original identity and verify durable
  state and peer convergence. Fence affected writes if integrity is uncertain.
  T12 checks observations against the independent schedule.
- Communications prepares a redacted update with confirmed impact, remaining
  uncertainty and next review. Hold for audience, channel and content approval.
  Keep raw evidence restricted and access audited. Exclude credentials,
  identifiers and board content from telemetry and updates.

## Restoration decision after G

1. **Verify collection.** Under [ADR 0302](../adr/0302-observability-backup-and-recovery.md),
   match authenticated sealed snapshots and status to deployment, profile,
   run and window. Account independently for expected producers, updates,
   scrapes and retained journey observations by deadline. Check rejected
   updates, missing observations and saturated accounting. The
   [interval recorder](t11-operational-metrics.md#private-offline-interval-recorder)
   alone always reports unknown coverage. Late or duplicate data cannot
   repair finalized gaps. Require fresh complete coverage windows to clear
   the coverage incident.
2. **Check each active rule separately.** Match the independently approved
   source, deployment, rule, profile, journey and cohort. Require evidence
   after the last breach within freshness limits for the approved duration,
   consecutive count and volume. Verify queue depth at the approved recovery
   level with no saturation rejections, latency and resource headroom, the
   required successful probe run and complete journey recovery windows.
   Invalid or missing evaluator configuration means coverage loss, names-only
   diagnostics and no verdict, page or clearance by that evaluator.
3. **Keep the incident open here.** F and G cannot supply missing approvals,
   user journey evidence or receipt reconciliation. SRE verifies service
   recovery and integrity before lifting controls, records the loss boundary
   or an explicitly owned unresolved item, and assigns follow-up for gaps.
   Retain the UTC timeline, build SHA, environment, profile, evidence
   references, observed decisions, defects and reviewer in the restricted
   record. Communications closes the loop with approval.

Run `python3 -I -B tests/verification/test_operator_metrics_reset.py -v` at
the repository root. This checks synthetic arithmetic and references only.
GB-T11.04.01.V1 (#382) still needs approved owners and routes, independent
staged rehearsal and dated Discord and GoDaddy evidence.
