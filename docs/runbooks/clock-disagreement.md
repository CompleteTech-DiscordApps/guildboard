# Clock disagreement after a process restart

This synthetic tabletop follows the [T11 indicator rules][indicators]. It
separates UTC reporting-window attribution from elapsed journey duration. UTC
places an observation into its half-open reporting window; it does not measure
how long a journey took. Elapsed time is valid only when the start and end use
the same trusted monotonic clock for that journey. A process restart can make
the old and new process clocks incomparable.

No host clock is changed. All times and observations below are synthetic. A
paper decision or local fixture is not evidence about Discord, a browser, a
server or GoDaddy. Use the existing indicator and escalation rules; this
exercise adds no alert threshold.

## Synthetic timeline

| UTC time | Observation | Clock and coverage | Operator interpretation |
| --- | --- | --- | --- |
| 12:00:02 | Journey J-17 starts; first attempt is assigned to the 12:00–12:05 UTC window. | Process P-A, trusted monotonic clock `M-A`, elapsed origin 810.000 s. | Preserve the attempt's original UTC window and journey identity. |
| 12:00:04 | Process P-A reports an end marker with wall time 12:00:01. | Still `M-A`; the paired elapsed reading is 812.100 s. | The apparent wall-clock duration is −1 s. Do not record a negative journey duration: UTC disagreement does not change elapsed time. The valid same-clock elapsed duration is 2.100 s. |
| 12:00:05 | P-A exits; P-B starts. | P-B has monotonic clock `M-B`, elapsed origin 0.000 s. | A reset or different process clock is not a continuation of `M-A`. Keep the restart boundary. |
| 12:00:06 | A delayed event associated with J-17 arrives with UTC timestamp but no clock provenance. | Source process, boot identity, monotonic clock identity and paired reading are absent. | UTC may attribute the event to a reporting window if its timestamp is otherwise valid. It cannot establish elapsed duration or safely pair with either process clock. Mark the relevant timing/coverage unknown. |
| 12:00:07 | An independent synthetic service probe records a failed authorized open/write/read for the affected deployment. | Probe has its own scheduled UTC observation and complete probe coverage. | Treat this as an independently verified service failure for the probe indicator. It does not repair missing journey telemetry or establish the lost journey's duration. Escalate the service failure under the existing probe and incident rules. |
| 12:05:00 | The journey window closes with missing telemetry. | Journey coverage is incomplete. | Keep the evaluation unknown/incomplete. A missing window cannot pass acceptance or clear an active incident. |
| 12:10:00 | A later, fresh, complete synthetic probe window records successful authorized open/write/read for the same deployment. | Probe source and scheduled coverage are complete; the active rule's scope matches. | This can support recovery for the probe rule after its existing recovery requirements are met. It cannot by itself clear a separate journey-coverage incident. |

The clock discontinuity is a plausible explanation for conflicting timestamps,
not proof that the service was healthy. The independent failed probe is
positive evidence of a service failure during the telemetry gap. Preserve the
raw classified outcomes and their provenance; do not infer missing journey
events, reconstruct an elapsed duration across `M-A` and `M-B`, or claim a
recovery from a later wall-clock timestamp alone.

## Operator decisions

1. **Hold duration attribution at the restart.** Pair elapsed readings only
   when provenance establishes the same trusted monotonic clock and journey.
   Never subtract `M-A` from `M-B`, even if the records refer to one logical
   journey or their UTC timestamps appear adjacent. If the pair is missing or
   provenance is incomplete, report duration as unknown and retain the
   coverage gap.
2. **Keep UTC window attribution separate.** Assign each valid UTC observation
   to its reporting window according to the contract. Do not move an attempt
   to a different window to make its elapsed duration plausible. Record the
   original first-attempt window, eligible counts, outcomes, exclusions and
   coverage status.
3. **Escalate independently verified failure.** The probe failure is bad for
   the probe indicator under its existing eligibility rule. Open or continue
   the applicable investigation and route it through the approved on-call
   path. Missing journey coverage remains unknown; it is not a pass and does
   not cancel the probe failure.
4. **Require scoped recovery evidence.** A later successful probe is relevant
   only to the same deployment and applicable rule. Clearing requires fresh,
   complete, sufficient evidence matching the active alert's rule and scope,
   under the contract's configured recovery requirements. Incomplete journey
   coverage cannot clear a journey or telemetry coverage incident. If the
   needed source, provenance, or complete recovery window is unavailable,
   keep the incident open and escalate the evidence gap.

## What remains unknown and who supplies evidence

The elapsed duration for any event without paired readings on a documented
single monotonic clock remains unknown. The missing telemetry's underlying
journey outcome, exact start/end relationship across restart, cause of the UTC
disagreement, and extent of service impact are also unknown. The probe failure
establishes the synthetic service failure observation only; it does not prove
which component failed or establish recovery.

The SRE/on-call owner follows the approved route and records the incident,
deployment, rule, window, provenance and missing evidence. T10 supplies
authorized host/process lifecycle and restart evidence; T8 supplies probe and
transport observations; the relevant journey producer/verification owner
supplies complete, provenance-bound observations. The designated incident
decision owner decides whether the applicable recovery evidence meets the
existing rule. This exercise names roles, not people, and does not send
communications or establish an on-call assignment.

The local tests below verify only this synthetic decision model. A real
incident, service recovery, timing source, monitoring configuration, alert
delivery, Discord client or VPS behavior requires evidence from its authorized
owner and environment.

[indicators]: ../specifications/GB-T11-S1-sre-operations-contract.md#indicators-and-alert-evaluation
