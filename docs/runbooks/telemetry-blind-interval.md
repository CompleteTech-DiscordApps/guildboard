# Tabletop: telemetry blind interval

**Evidence level:** synthetic tabletop and offline fixture only. This exercise
uses the provisional GB-T11.S1 candidate rules as inputs. It does not configure
alerts, contact a responder, access a collector, or establish operational
acceptance. Run it with fabricated observations and redact the evidence
references in the worksheet.

## Purpose and roles

Exercise the response when ordinary request traffic looks healthy immediately
before collection stops. The responder must distinguish a failed service from
an unavailable collector and from incomplete telemetry evidence. The facilitator
reads the timeline; the responder records decisions; an observer compares them
with the expected outcome. Simulate approvals, custody receipts and handoffs on
paper. Do not use live systems or real contact paths.

Treat healthy request traffic as context only. It cannot prove that a scheduled
probe succeeded, that collection covered an interval, or that the collector
received the final window. Use the documented telemetry access callback for
synthetic authorized and denied reads: its durable access evidence identifies
reader, scope, time and outcome without credentials or payload. Keep the final
window under custody until an authenticated exact-window receipt or an approved
protected-spool receipt proves handoff. The independent scheduled probe remains
a separate observation source and schedule.

## Decision rules for the exercise

Use five-minute telemetry windows and a separately scheduled one-minute probe.
The times and outcomes below are fabricated. Apply the T11 candidate inputs as
written:

- Two consecutive incomplete five-minute coverage windows open a separate
  telemetry coverage incident, even when the independent probe succeeds.
- Three consecutive failed or missing scheduled probe minutes are a candidate
  service alert. A healthy request sample does not replace a missing probe.
- A service failure requires failed independent probe observations; collector
  unavailability alone is not a service failure.
- Count each scheduled minute and each expected telemetry window once. A
  duplicate delivery is retained as duplicate evidence for audit, not counted
  as a second observation or a new consecutive window.
- Resume reporting only after custody and coverage are reconciled: the missing
  expected windows are accounted for, every accepted window is bound to the
  correct deployment/profile/source and interval, duplicate windows are
  deduplicated, and fresh complete evidence meets the applicable rule's
  recovery criteria. For probe recovery, require fresh successful scheduled
  minutes. For coverage recovery, require fresh complete coverage windows.
  Keep any active incident open when evidence is stale, incomplete, mismatched,
  or lacks independent verification.

A process restart during handoff creates another evidence gap: in-process
`overloadDenials()` counts do not survive the telemetry instance. Record that
counter as unavailable after restart, never as zero. Reconcile access and
handoff receipts and independent evaluator evidence; do not infer that no
requests were denied. Restart alone neither proves a service failure nor clears
an active incident.

## Worked synthetic timeline

All times are UTC on a fictional date. `good` and `failed` are fabricated
independent probe results. Collector state is about evidence delivery, not
application health.

| Time | Expected interval/event | Synthetic observation | Responder decision |
| --- | --- | --- | --- |
| 12:00 | Probe minute 12:00; telemetry window 12:00–12:05 begins | Probe good; ordinary synthetic traffic appears healthy | Record both observations separately. Do not infer future coverage. |
| 12:04 | Probe minute 12:04 | Probe good; last collected telemetry snapshot reports healthy samples | Keep the snapshot provisional until exact-window custody is confirmed. |
| 12:05 | Window 12:00–12:05 closes | Collector becomes unavailable before authenticated receipt; handoff callback returns false | Mark the window incomplete. Preserve its expected identity and receipt failure. Do not call this a service failure. |
| 12:05–12:10 | Window 12:05–12:10; probes 12:05–12:09 | Probe minutes 12:05 and 12:06 good; 12:07 missing; 12:08 failed; 12:09 missing | Window is incomplete. The candidate service-alert input is met at 12:09 by three consecutive failed/missing minutes: 12:07 missing, 12:08 failed and 12:09 missing. Keep it separate from the coverage incident. |
| 12:10 | Window 12:05–12:10 closes | Process restarts during handoff; volatile overload-denial counter is lost; no durable exact-window receipt exists | Preserve missing counter as unknown. The second consecutive incomplete coverage window opens the candidate telemetry incident. |
| 12:10–12:15 | Window 12:10–12:15; probes 12:10–12:14 | Probe 12:10 failed, 12:11 missing, 12:12 failed; collector still unavailable | The failed/missing run is unbroken from 12:07 through 12:12 (six minutes), so the candidate service-alert input remains met. Keep it separate from the coverage incident. |
| 12:16 | Late handoff delivery | A receipt for window 12:00–12:05 arrives; a duplicate of the same window follows | Verify binding and custody. Count the exact window once; the duplicate changes no coverage streak or probe count. Re-evaluate earlier expected windows only under the independent evaluator’s ordering rules. |
| 12:20 | Recovery evidence | Collector returns; exact windows 12:10–12:15 and 12:15–12:20 have authenticated receipts, correct bindings and complete coverage; probes 12:17–12:19 are good | Coverage has fresh complete evidence, but apply the required consecutive recovery-window count before clearing coverage. Probe has only three fresh successes so far; continue the required fresh successful run before clearing the service alert. |

**Expected classification:** the interval 12:00–12:10 is initially incomplete
because the collector did not confirm exact-window custody, despite healthy
traffic and early good probes. The independent probe first fails at 12:08 and
meets the candidate service-alert input at 12:09; the failed/missing run
continues through 12:12. The restart separately removes
volatile overload-count evidence. These facts must not be collapsed into one
“outage” label. A late exact receipt can repair custody for its bound window,
but cannot manufacture missing producer observations or clear another rule.
The exercise ends with recovery pending until each active rule has its own
fresh, complete recovery evidence and required consecutive windows.

## Blank responder worksheet

Use a new copy per exercise. Record only redacted synthetic references.

| Field | Response |
| --- | --- |
| Exercise date/time (UTC), fixture version and source SHA | |
| Facilitator / responder role / observer role (synthetic labels only) | |
| Expected deployment, profile, source and schedule (synthetic identifiers) | |
| Last confirmed healthy observation and its source | |
| Expected windows/minutes, including missing intervals | |
| Collector reachability and exact-window custody evidence | |
| Access callback outcome and redacted evidence reference | |
| Independent probe outcomes, sequence and missing minutes | |
| Duplicate window IDs and deduplication decision | |
| Restart time and volatile evidence now unavailable | |
| Classification: collector unavailable / incomplete evidence / observed service failure | |
| Candidate rule input reached; evidence and interval | |
| Reporting paused or resumed; exact recovery evidence | |
| Incident/handoff owner role and simulated acknowledgment | |
| Unresolved gaps, next evidence deadline and follow-up owner role | |
| Observer expected vs. observed decision; pass / fail / blocked | |

Do not enter credentials, payloads, real names, private addresses, live
endpoints or unredacted operational records. The independent rehearsal, approved
owners and routes, actual collector and service observations, restart behavior,
and real Discord/GoDaddy acceptance remain outside this exercise.
