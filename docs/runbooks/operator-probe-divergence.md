# External probe and user journey divergence: tabletop

This is an offline exercise for `GB-T11.04.01.V1` (T11 SRE operations
contract v1). Its facts are synthetic. The thresholds below are provisional
trial rules from the [T11 contract](../specifications/GB-T11-S1-sre-operations-contract.md#indicators-and-alert-evaluation),
not live alert policy or a platform run. This tabletop neither contacts
responders nor proves Discord, host, probe, journey, telemetry or recovery
behavior.

## Trial rules used

- A scheduled probe minute is counted once. Failed and missing minutes are
  bad, including during planned maintenance. Three consecutive failed or
  missing minutes open a service investigation. A passing scheduled run is
  required as independent probe recovery evidence.
- Journey rate evaluation needs a closed five-minute window with at least 20
  eligible observations. Two consecutive windows each with more than 5%
  known bad open a service investigation. Insufficient traffic does not page
  on rate; the independent scheduled probe remains useful in low traffic.
- Two consecutive incomplete five-minute windows open a separate telemetry
  coverage follow-up. Missing telemetry is not zero failures, and good probes
  do not repair missing journey coverage.
- A journey's eligible denominator includes good, bad, and known eligible
  unknown outcomes. Unknown eligibility is separately counted outside it;
  authorization denials are exclusions. A window with missing coverage cannot
  pass acceptance.
- Every open condition needs its own fresh, complete recovery evidence for the
  same deployment, rule, profile, journey and cohort. Probe recovery, journey
  recovery, and coverage recovery are separate decisions. Do not declare
  recovery from one green signal or an incomplete window.

## Synthetic minute timeline

The exercise clock is arbitrary; each `P` entry is one scheduled minute. `F`
means failed, `M` missing, and `G` good. The journey counts cover the named
closed five-minute windows only. `?` is an eligible unknown outcome.

| Minute | Scheduled probe | Journey evidence | Coverage | Injected context |
| --- | --- | --- | --- | --- |
| 00 | G | 2 eligible: 2 good | complete | Low traffic; no journey rate decision at this volume. |
| 01 | G | 1 eligible: 1 good | complete | Low traffic continues; the independent probe still runs. |
| 02 | F | 5-minute W1: 20 eligible, 2 bad, 18 good | complete | Planned maintenance; the scheduled probe failure still counts. |
| 03 | F | W1 remains open | complete | Planned maintenance continues. |
| 04 | F | W1 closes | complete | Third consecutive failed probe minute. |
| 05 | G | W2 opens: 20 eligible, 2 bad, 17 good, 1 `?` | complete | Maintenance ended. W2 bad rate is 10%; the one unknown stays in denominator. |
| 06 | G | W2 closes | complete | Second consecutive qualifying bad journey window (W1 was 5%). |
| 07 | G | W3: 20 eligible, 1 bad, 19 good | incomplete | Probe is good; journey telemetry is incomplete. |
| 08 | G | W4: 20 eligible, 0 bad, 20 good | incomplete | A second consecutive incomplete window; another good probe does not fill coverage. |
| 09 | G | W5: 20 eligible, 0 bad, 20 good | complete | First complete candidate recovery window for journey and coverage. |
| 10 | G | W6: 20 eligible, 0 bad, 20 good | complete | Second complete candidate recovery window. |

The exact threshold edges are deliberate: W1 and W2 each have 20 eligible and
10% known bad, meeting the journey trigger. Exactly 5% known bad is the
non-triggering edge (covered by the companion test). Minutes 02–04 meet the
three-minute probe trigger. W3–W4 meet the two-window coverage trigger despite
passing probes.

## Worked classifications

| Evidence in timeline | Classification | Response and recovery evidence |
| --- | --- | --- |
| Minutes 00–01 have very few journey observations, while probes pass. | No journey rate page; low traffic is not evidence of health or failure. | Keep scheduled probes as independent service evidence. No incident is opened from insufficient journey volume. |
| Minutes 02–04 are three failed scheduled probes, including planned maintenance. | Open a service investigation at minute 04. Maintenance does not waive the trial rule. | Investigate service/probe path. Clear this condition only after a fresh approved run of successful scheduled minutes. Journey evidence cannot substitute. |
| W1 and W2 are closed windows with 20 eligible each and 2 known bad each (10%). | Both consecutive windows exceed 5%, triggering the journey service investigation. Exactly 1 bad out of 20 (5%) does not trigger by itself. | Investigate the affected journey and cohort. Clear only with fresh, consecutive, complete qualifying journey windows at approved sample volume and within the bad-rate limit. Probe greens do not substitute. |
| W3 and W4 are incomplete while probes pass at minutes 07–08. | Open a separate telemetry coverage follow-up after W4. Do not call journey service recovered or infer zero bad outcomes. | Route telemetry follow-up to its owner. Close only with fresh, complete coverage windows. Service investigation status remains independently governed by its journey recovery evidence. |
| W5 and W6 are complete, all-good journey windows, and probes remain good. | Candidate journey recovery evidence and candidate coverage recovery evidence are present; probe recovery evidence is also present after the failed streak. | Assess each condition separately against its own same-scope recovery rule. The exercise supplies evidence for review; it does not enact a live clear or claim a real incident recovered. |

## Blank observer worksheet

| Field | Record |
| --- | --- |
| Exercise UTC time / source revision |  |
| Facilitator / decision owner / observer |  |
| Synthetic deployment, profile, journey and cohort |  |
| Probe minute sequence and scheduled/missing counts |  |
| Journey windows: eligible, good, bad, eligible unknown, unknown eligibility, exclusions |  |
| Coverage state and missing fields by window |  |
| Service investigation decision, trigger rule and minute |  |
| Telemetry follow-up decision, trigger rule and window |  |
| Open conditions and required independent recovery evidence for each |  |
| Evidence references, gaps and follow-up owner |  |
| Exercise result and limits |  |

Use `unknown` for absent evidence. Keep a service investigation distinct from
telemetry follow-up. Do not fill missing coverage with inferred outcomes or
merge recovery evidence across conditions.

## Offline check

```sh
python3 -I -B -m unittest discover -s tests/verification -p test_operator_probe_divergence.py -v
```

The check recalculates only these synthetic streaks, denominators and
threshold edges, and checks that the written classifications agree with the
timeline. It is not a probe, telemetry capture, alert-policy configuration,
incident response, operational rehearsal or platform verification. Live
threshold approval, routing, responders, and independent staged recovery
evidence remain open with the T11/SRE and approved environment owners.
