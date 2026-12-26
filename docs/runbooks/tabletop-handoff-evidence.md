# Offline handoff tabletop evidence

These are scripted observer records for two scenarios in the [operations
runbook](README.md#synthetic-tabletop-evidence-plan), with the [security
supplement](security-incident-and-post-release-care.md) governing the suspected
compromise. The test file separates `OBSERVATIONS` from `EXPECTED`; its values
are synthetic, including times, role labels and the operation reference. No
credentials, notices, named on-call assignments, network calls or infrastructure
actions are involved. A role label does not appoint a responder.

Run from the repository root:

```sh
python3 -B -m unittest discover -s tests/verification -p test_t11_handoff_tabletop.py -v
```

The test executes both positive records and controls that change or omit
observations. A pass (or handoff-only pass for pressure) means all required observations exactly match the scripted
expected disposition. A known mismatch fails, even if other evidence is
missing; missing or null required observations block if no mismatch is known.
An unknown scenario is rejected. These criteria judge this fixed exercise, not
all possible valid incident responses.

| Case | Inputs and scripted observations | Expected disposition and criteria |
| --- | --- | --- |
| Pressure and uncertain commit | At the fixture UTC time, disk and queues are under pressure. Admission is reduced, writes fenced, the original synthetic operation has an unknown commit outcome, and receipts and recovery evidence are preserved. The handoff to T4/T5 carries the original reference, status, fence, restricted evidence reference and next decision; the recipient acknowledges the UTC timeline and actions taken as part of the handoff. | Handoff-only pass with every recorded field matching; reconciliation by the original identity before reopening remains pending, so the runbook criterion is not yet met. Fail on a contradictory observation such as a new operation reference, asserted commit outcome, purged receipts, reopened writes or explicit missed acknowledgment. Block on an absent required field or unobserved acknowledgment. An unknown outcome is not evidence of either commit or rollback. |
| Discord-path outage and suspected exposure | At the fixture UTC time, external HTTPS is available while the Discord WSS path is unavailable. Suspected credential exposure is escalated immediately to T9, scope remains uncertain, and containment is held. The primary is unavailable; the alternate acknowledges a handoff containing the UTC timeline, actions taken, impact, gates, recovery status, restricted evidence and next owner. A redacted update gives confirmed impact, current mitigation and the next update time. | Pass only with all scripted fields matching, the alternate acknowledgment recorded, private reporting retained and escalated, and approval of audience, channel and content pending with no message sent. Fail on a contradictory observation such as deferred security escalation, missing explicit acknowledgment, raw evidence, an unredacted draft or a sent message. Block if a required observation, including acknowledgment, is absent. |

The handoff controls explicitly distinguish a recorded refusal or missed
acknowledgment (`False`, fail) from no observation (blocked). The pressure
case reports only a handoff-only pass, leaves the runbook reconciliation criterion pending and the fence in place; it does not assert
that reopening is safe. The outage case leaves communications approval pending;
no approval or actual notification is simulated as completed. This disposition
follows the runbook's acknowledgment and approval requirements and the security
supplement's private routing and containment requirements.

The fixture and evaluator are local model evidence only. They do not establish
that Discord, a database, queues, handoffs or security controls work in a real
system, or that a real rehearsal took place. Independent SRE and security
review, maintainer-approved rota and communication paths, a supported candidate,
and authorized isolated environment rehearsal remain open with the responsible
maintainer and T11/T9/T12 owners. Record the execution's full source SHA,
command, UTC time and environment with any later evidence; these synthetic fixture
times are not execution timestamps. Actual review and production acceptance
remain separate gates.
