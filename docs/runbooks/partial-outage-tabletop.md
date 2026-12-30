# Partial outage with a green HTTPS check: paper tabletop

This offline exercise extends the [outage triage and handoff](README.md#outage-triage-and-handoff), using the [GoDaddy operations guide](../godaddy-operations-guide.md#monitoring-planned) and the [accepted T11 operations contract](../specifications/GB-T11-S1-sre-operations-contract.md#incident-roles-and-handoffs). Every observation below is synthetic. Do not contact a host, Discord, a server, an operator, or a communications channel. Do not send either draft. A role label does not appoint a responder; approval stays pending.

## Exercise setup

SRE facilitates and makes the incident decision. T10 represents proxy and application service evidence; T4/T5 represent durable state and receipt evidence; T7 represents Activity observations; T12 observes whether the evidence supports each decision. T9 is consulted if evidence suggests disclosure or credential compromise. The observer records supplied evidence, missing fields, decisions, gate state and UTC exercise time. The exercise is a synthetic decision model, not a real rehearsal or diagnosis.

The initial report is deliberately contradictory: the independent HTTPS check is green, while one synthetic Activity cohort reports that live board updates stopped. For the same declared build and time window, the facilitator supplies these observations:

| Boundary | Synthetic observation | What it does and does not establish |
| --- | --- | --- |
| Activity | Affected cohort's last applied live cursor is behind; the view is stale. | Confirms a client symptom for that cohort, not whether a write committed. |
| Proxy | HTTPS check is green; a separate mapped WSS sample shows upgrade and frames. | HTTPS alone says nothing about WSS or board delivery. The WSS sample still does not prove a durable commit. |
| Application | An event was emitted for the synthetic board and scoped cohort. | Delivery or emission alone does not prove what SQL committed or what the client applied. |
| Durable state | The synthetic revision advanced and a receipt is present, while the affected Activity cursor remains behind. | Durable state and live delivery disagree. Preserve the receipt and original operation identity; do not replay as a new write or infer loss from the stale view. |
| Telemetry and comparison | First, telemetry is complete and an eligible comparison cohort is healthy under the same build, window, journey and approved profile. | If independently sourced, fresh, complete, sufficiently sampled evidence supports narrowing impact to the observed cohort only. It does not establish root cause. |

## Decisions and branches

1. **Declare and assign.** Record the UTC declaration time, confirmed user-visible impact, current unknowns, affected scope and incident owner. A sustained cohort symptom can justify declaring a service incident while cause and blast radius remain unknown. Keep the public HTTPS green observation separate from the Activity and WSS journey results. Do not label the incident a proxy, application or database diagnosis from these observations.
2. **Narrow impact only with comparable evidence.** Narrow to one cohort only when telemetry for that cohort and its comparison is independently sourced, fresh, complete, aligned to the same deployment, approved profile, journey and window, and meets the approved minimum sample count. Require a healthy comparison cohort and a cohort-specific failing journey. Record the source, counts, window, build and applicability. A green HTTPS check, missing telemetry, insufficient samples, aggregate-only data or a different profile cannot justify narrowing.
3. **Branch: telemetry disappears.** Mark the affected telemetry window incomplete and the telemetry coverage status unknown. Do not treat absent signals as zero failures or as recovery. Do not narrow scope. Keep the affected write hold in place while durable acceptance, receipts and client reconciliation remain uncertain; route the missing-coverage incident through the approved SRE path. Preserve restricted evidence references and request the next complete window from the owning role. The runbook's separate coverage rule is two consecutive incomplete five-minute windows; this paper inject does not claim that a real alert fired.
4. **Branch: the comparison cohort also fails.** Expand impact to at least both observed cohorts and keep broader scope unknown until other applicable cohorts are checked. Do not retain a one-cohort impact statement or infer a shared cause from correlation. Keep write gates for affected scopes held wherever durable state, receipts or reconciliation are uncertain; T4/T5 must reconcile original operation identities and durable revisions before any affected write hold can be considered for release.
5. **Retain or release a write hold.** Retain the hold for any affected scope with commit-unknown operations, a durable state / receipt mismatch, incomplete coverage, missing cohort evidence, or unverified client reconciliation. Narrowing impact does not itself release a hold. Consider release only after T4/T5 confirms the affected scope's durable revisions, receipts and asset/state integrity, reconciles every uncertain operation using its original identity, and T7/T8 evidence shows authorized clients rejoined and caught up to the verified durable cursor. SRE records the scope and rationale; a missing check keeps the hold.
6. **Declare recovery.** Recovery is a separate decision after the write gates are safe. Require fresh, consecutive, complete recovery windows for the same deployment, approved rule, profile, journey and cohort, with approved sample volume and the contract's applicable recovery signal. Also require verified durable receipts/state, client convergence to the durable cursor, no unresolved acknowledged-loss boundary, and resolved or explicitly owned telemetry gaps. Record the measured window, evidence references, data-loss disposition, decision owner and UTC declaration. Green HTTPS or a single successful update cannot declare recovery. If any required observation is unknown, record recovery as undetermined and keep the incident open.

## Redacted draft updates

These drafts are local exercise text only. Replace bracketed fields only with approved, confirmed information. `approval pending` is a gate, not a simulated approval. Do not send.

**Initial update:** “We are investigating delayed live board updates affecting [confirmed cohort or ‘scope under investigation’]. The HTTPS check is currently green; this does not confirm board update delivery. [Confirmed mitigation or ‘no mitigation confirmed’]. Next update: [UTC time]. Audience, channel and content approval: pending.”

**Widened impact update:** “Live board update delays are observed in [confirmed cohorts]; the comparison path is also affected. Scope and cause remain under investigation. [Confirmed mitigation or ‘no mitigation confirmed’]. Next update: [UTC time]. Audience, channel and content approval: pending.”

## Observer record and evidence status

Record UTC exercise time, source revision, facilitator, decision owner, observer, injected branch, exact supplied observations, source/profile/window/sample details, observed decision, write-hold scope, recovery gate, restricted evidence reference, draft approval state and follow-up owner. Use `unknown` for unavailable evidence; never fill a gap with an inference. Missing required evidence means **blocked**. A known unsafe decision (unsupported narrowing, premature hold release, unsupported recovery declaration, or sending a draft) means **fail**. A decision supported by all stated evidence may pass this bounded exercise only; it is not evidence of system behavior.

Local model check:

```sh
python3 -I -B -m unittest discover -s tests/verification -p test_partial_outage_tabletop.py -v
```

This fixture checks references and scripted decision branches only. It does not verify Discord Activity behavior, Nginx, application delivery, SQL state, telemetry, real thresholds, alert routing, operator handoffs or recovery. Those remain unproven and need authorized staged evidence from T7/T8, T4/T5, T10, SRE and T12 under the applicable gates; approved ownership, communication paths and independent review also remain open. No host was contacted and no update was sent.
