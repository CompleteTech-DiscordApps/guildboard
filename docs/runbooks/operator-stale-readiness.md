# Upstream ready, local admission closed

Offline incident rehearsal for contradictory readiness and admission evidence.
Use synthetic records only. No live infrastructure commands are supplied or
implied. This exercise does not authorize traffic restoration, restart, or an
operator action.

## Evidence to compare

The process-local shutdown coordinator closes admission synchronously when
shutdown starts. `isAcceptingWork()` is a process-local readiness observation;
`admit()` at the final boundary is the evidence for whether a new operation was
accepted. An upstream or cached probe can still report ready after that local
cutoff. Treat those as different observations, not as a contradiction to
resolve by trusting the green probe. Admitted work can remain pending at the
drain cutoff and settle later. Reconnect cleanup and telemetry flush have
separate outcomes; a late or incomplete telemetry record cannot settle an
operation.

| Evidence | What it can distinguish | What it cannot establish |
| --- | --- | --- |
| Fresh, same-invocation upstream route and response observation | Whether requests still reach the intended invocation or a stale route | Whether local admission accepts work or prior work drained |
| Local coordinator admission state and a refused admission observation | Whether the process has closed its final admission boundary | Whether admitted work committed or failed |
| Drain aggregate and original receipt reconciliation | Whether admitted work is pending, failed, or settled | Whether the upstream route is current |
| Probe step timestamps and run identity | Whether HTTPS, WSS, open, write, and read belong to one complete probe attempt in the expected minute | A newer status assembled from steps across retries |
| Telemetry source time, coverage, and freshness | Whether the observation is delayed, incomplete, or current under the approved profile | That missing telemetry means zero activity |
| Unaffected peer observations | Whether the symptom is isolated to one invocation or shared | That the affected invocation is safe to admit |

Classify **stale routing** only when fresh route-generation/invocation evidence
shows the upstream is serving an old or unintended target while local
admission evidence is independently available. Classify **blocked drain** only
when the local invocation is identified and the coordinator reports pending or
failed admitted work, with original receipt reconciliation still outstanding.
Both may be true, and neither classification is justified by an upstream
"ready" result alone. If route identity, local admission, drain counts, probe
completeness, or telemetry freshness is unknown, record the distinction as
unresolved.

## Rehearsal sequence and handoffs

1. **Hold and timestamp.** Incident lead records the synthetic scenario, UTC
   observation times, source revisions, route/invocation identity, and current
   traffic fence. Keep restoration held while observations disagree or are
   stale, incomplete, or unattributed.
2. **Compare the edge and process.** T10 deployment responder supplies fresh
   route-generation and invocation evidence. T10 and the API owner separately
   report local `isAcceptingWork()` and final-boundary admission observations.
   A green edge probe does not override a local refusal.
3. **Account for the drain.** T4/T5 report aggregate admitted, pending, failed,
   and settled counts and reconcile any commit-unknown work using its original
   scoped identity and receipt procedure. Do not infer commit or rollback from
   a timeout, process exit, or late telemetry.
4. **Check probe and telemetry quality.** T11 verifies that the five probe
   stages are complete, ordered, successful, and from one eligible attempt.
   T11 also records source time, coverage, and freshness for telemetry. A
   success assembled from a different minute or from retry fragments is not a
   successful current probe.
5. **Compare the peer.** T10 and T11 obtain an independently timestamped
   observation from an unaffected peer. A healthy peer narrows the scope; it
   does not clear the affected invocation.
6. **Decide whether to continue the hold.** Keep traffic restoration held if
   any route or invocation is unidentified, local admission contradicts
   upstream readiness, admitted work is pending/failed/unreconciled, the probe
   is missing/failed/stale/incomplete, telemetry freshness or coverage is
   unknown, or the peer comparison is absent. These are evidence gaps, not new
   timeout values. The authorized decision owner may consider restoration only
   after fresh independent observations resolve each applicable gap, admission
   and drain evidence agree, required probe steps and telemetry are current,
   and the original work is reconciled. This rehearsal records no such
   approval.

| Role | Handoff |
| --- | --- |
| Incident lead / authorized decision owner | Maintain the hold, keep one timestamped evidence record, and make any later restoration decision under existing authority. |
| T10 deployment responder | Route, invocation, edge response, peer comparison, and host/supervisor evidence. |
| API owner and T4/T5 | Local admission and aggregate drain evidence; original receipt reconciliation for uncertain durable work. |
| T11 observability owner | Probe attempt completeness and telemetry source time, freshness, and coverage. |
| Fresh independent observer | Repeat the relevant route, local admission, probe, peer, and telemetry observations; record what was independently observed and what remains unavailable. |

## Worked synthetic example

At synthetic 14:02 UTC, edge probe `edge-run-A` reports HTTPS and WSS success
for invocation `old-7`; its cached status says `ready`. The affected process
`api-8` reports local admission closed, and a fresh final-boundary attempt is
refused. Its shutdown drain says one operation is pending. Telemetry source
time is 13:58 UTC and coverage for the current observation is incomplete. Peer
`api-9` independently reports local admission open and a complete current
probe. The old edge invocation plus the separate `api-8` identity supports a
stale-route hypothesis; the pending drain independently supports a blocked
drain on `api-8`. The peer does not clear either condition. Hold restoration.
T10 must establish current route/invocation evidence; T4/T5 must reconcile the
pending original operation; T11 must obtain complete, fresh probe and telemetry
observations. A fresh independent observer records the results. No recovery is
declared by this example.

## Blank observation sheet

```text
Scenario ID / source revision:
Observer role / independent observer:
Observation time (UTC):
Traffic fence state / evidence reference:

Affected route generation / invocation / source time:
Affected local admission state / final-boundary result / source time:
Drain aggregate (admitted, pending, failed, settled):
Original receipt reconciliation status / evidence reference:
Probe run ID / scheduled minute / https / wss / open / write / read:
Telemetry source time / freshness / coverage:
Unaffected peer route / admission / probe / source time:

Classification: stale routing / blocked drain / both / unresolved
Evidence supporting classification:
Evidence gaps and owner:
Restoration held? Why:
Fresh independent observation and result:
Authorized decision owner / decision / time (leave blank until actually made):
```

## Evidence and limits

The process-local behavior is specified in [graceful shutdown verification](../verification/t11-graceful-shutdown.md)
and exercised by [`tests/engineering/t11-graceful-shutdown.test.mjs`](../../tests/engineering/t11-graceful-shutdown.test.mjs).
The probe attempt rules are implemented by
[`scripts/verification/t11_probe_steps.py`](../../scripts/verification/t11_probe_steps.py)
and exercised by
[`tests/verification/test_t11_probe_steps.py`](../../tests/verification/test_t11_probe_steps.py).
The probe evaluator requires one eligible minute and preserves missing stages;
shutdown tests cover synchronous admission closure, refusal after closure,
pending work, and separate cleanup outcomes. These are repository tests and
synthetic evidence, not proof of an upstream proxy, real service, telemetry
pipeline, peer, Discord, or GoDaddy behavior. Fresh independent observation,
actual execution, and approval remain pending with the operational owners.
