# Offline maintenance intake exercise

Use this desk exercise with the [intake guide](../maintenance-intake.md), its
[verification handoff](../maintenance-intake.md#verification-handoff), and the
[T13 release contract](../specifications/GB-T13-S1-documentation-release-contract.md).
Every release, role, date, source, count and decision below is invented for this
exercise. There is no supported application release or authorized collection
established by these examples. Do not submit them or edit a shared index. They
are not measurements, release activity, approval, or verification of a platform.
The expected decisions model the procedure; they are not actual maintainer or
reviewer decisions. Issue [#448](https://github.com/CompleteTech-DiscordApps/guildboard/issues/448)
remains open; the prospective verification handoff is
[#449](https://github.com/CompleteTech-DiscordApps/guildboard/issues/449).

## Blank private decision record

Copy this template only into an appropriately restricted record when a real
intake is authorized. Missing prerequisites leave it pending. Follow the
[security policy](../../SECURITY.md) for suspected vulnerabilities or tenant
exposure; never include their details in public intake.

```text
Intake key / problem:
Intake owner role / review date:
Release version / full source SHA / artifact-index SHA-256:
Supported surface / coarse environment class / release-scope decision:
Source purpose / approved measures and window / access roles:
Retention and deletion / disclosure rule and approval:
Restricted evidence reference / access owner:
Workflow / expected behavior / impact / workaround:
Signal / units / UTC window / numerator / denominator / baseline definition:
Coverage and gaps / confidence / duplicate and interruption reconciliation:
Dependencies / estimated effort / proposed owner role:
Measurable acceptance criteria / evidence question:
Disposition / mandatory work link and owner, if applicable:
Optional ordering rationale / maintainer and affected reviewer / decision date:
Next check / outstanding evidence / revisit trigger:
Summary disclosure decision:
```

Record no board or message content, identifiers or hashes of people or guilds,
session IDs, tokens, addresses, screenshots, raw logs or free-text exports in
summaries. Restricted evidence references and access owners belong in the
private record. If disclosure is not approved or redaction is uncertain,
withhold the summary, including potentially revealing differences between
summaries. Missing data is not zero.

## Set up the exercise

Pretend an intake owner and review date are designated and that a fictional
release scope decision authorizes R1's surface and environment, and the sources'
purpose, measures, UTC windows, access, retention and deletion. These are
assumptions for the exercise only. The fictional release identities are:

- R1: version `0.1.0-example.1`, source SHA `1111111111111111111111111111111111111111`,
  and artifact-index SHA-256 `aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa`.
- R2: version `0.1.0-example.2`, source SHA `2222222222222222222222222222222222222222`,
  and artifact-index SHA-256 `bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb`.

R2 has a higher version and a distinct index digest as well as a different
source revision. Treat each as a separate identity, not as a verified artifact.
For this exercise, UTC days 1–4 are January 1–4, 2030; each day runs from 00:00 UTC to the
next day at 00:00 UTC. All observations
are synthetic, restricted to the imaginary intake owner and affected reviewer;
their source references below are labels, not actual evidence locations.

For the rate examples, the surface is the same fictional supported Activity
surface and the environment is a coarse desktop class. The approved measure is
failed launch attempts / eligible launch attempts; one attempt is one
measurement, even if it is a retry of the same incident. These are attempts,
not unique incidents or users. Baseline and observation use the same eligibility
and failure definition and coverage for this illustrative source. Assume no
approved summary disclosure rule, even though source collection is authorized.

## Replay the inputs

1. **Launch need, R1.** Source A, UTC days 1–2: 12 failures / 600 eligible
   attempts = 2%. Baseline, preceding UTC days: 5 / 500 = 1%. The difference is
   1 percentage point, or twice the baseline rate; it does not establish a
   cause. Coverage is the fictional desktop source only. Record key
   `launch/R1`, the source and baseline references, the bounded launch workflow,
   expected successful launch, impact (launch can block entry), and workaround
   (retry, which may also fail). Propose an optional item for independent
   prioritization. Example acceptance: on a future approved comparable window,
   report the same failure measure and show a reduction from the observed 2%;
   the maintainer must agree the actual target and verification plan separately.
   Owner role: Activity maintainer; estimated effort: medium; dependency:
   approved comparable evidence. Withhold the summary: disclosure approval is
   absent. The private record can still carry the proposed disposition under the
   exercise's source-authorization assumption.
2. **Interrupted overlapping retry.** An intake draft for source B was
   interrupted before disposition. B covers days 2–3 and reports 10 / 500;
   its day 2 partition is the same evidence as A's day 2, 4 / 200, and day 3
   is 6 / 300. Resume from the last complete `launch/R1` record, match the key,
   release, measure and source partitions, and discard the incomplete draft as
   a separate decision. Reconcile B with A: add only day 3, yielding
   (12 + 6) / (600 + 300) = 18 / 900 = 2%. Naively adding B in full gives
   22 / 1100 and counts day 2 twice. Retain both restricted references and the
   overlap explanation; update the observation window to days 1–3 and keep one
   complete disposition. If overlap cannot be established, do not add counts;
   leave reconciliation pending until the source owner supplies partitions.
3. **Changed source revision.** A new fictional input for the same launch
   problem has identity R2 and 3 / 150 = 2% on day 4. Create `launch/R2`,
   linked to `launch/R1` but distinct: a changed full source SHA changes the
   release identity. Do not add it to R1 or compare identities as a trend
   without a documented justification and comparable evidence. Its baseline
   and release scope approval are not supplied: keep R2 pending, not zero, until
   the owner supplies them. Withhold its summary too.
4. **Missing coverage.** A fictional touch-class reconnect source reports no
   denominator because that surface was not covered. Create `reconnect/R1`
   as provisional: no rate can be calculated, and missing coverage does not
   mean no failures. The proposed owner is the Activity maintainer; request an
   approved measure, eligible denominator, baseline, impact and coverage before
   deciding priority. Revisit when that evidence is available.
5. **Separate enhancement.** A fictional dated accessibility review of a
   defined set of tasks reports an unmet keyboard navigation workflow, with a
   documented workaround that takes extra steps. Record `navigation/R1`
   independently, as an evidenced nonessential enhancement, not a launch
   incident. Owner role: interface maintainer; effort: small; dependency:
   accessibility reviewer. Example acceptance: the affected task can be
   completed by keyboard alone in an agreed task-based review. The review is
   synthetic and does not prove accessibility. Withhold the summary without
   disclosure approval.
6. **Mandatory gap and hosting hypothesis.** A fictional operations review
   identifies missing restore evidence for the required VPS. Route `restore/R1`
   to the existing mandatory recovery work item and its owner using a safe
   restricted reference; preserve that item's status and acceptance criteria.
   For the exercise those work item and owner references are placeholders that
   must be located by a real maintainer. Separately record `hosting/R1` as
   provisional optional research: the hypothesis is that managed hosting
   could reduce operational work; no measured problem or benefit is established.
   Ask whether a measured operational burden exists, and plan a comparable
   workload and recovery evaluation against the mandatory VPS baseline before
   any hosting decision. Revisit when approved measurements and scope exist.
   This research does not replace the mandatory gate.

## Compare the optional needs

For practice, pretend a maintainer and affected workstream reviewer examine the
same recent synthetic evidence on a fictional review date. Rank `launch/R1`
first: the reported failures block entry, whereas `navigation/R1` has a usable,
though inconvenient, workaround. Then consider frequency or breadth, evidence
strength and recency, and workarounds; the two measures describe different
workflows and must not be compared as identical rates. The launch rate has a
comparable baseline but only desktop coverage; the navigation review has
bounded task evidence but no population frequency. Small estimated effort for
navigation may help schedule it or a smaller investigation, but does not erase
the greater described blockage. This is an illustrative rationale, not a
binding priority or policy threshold. Actual ordering needs the maintainer,
affected reviewer, decision date and next check recorded. Neither `restore/R1`
nor the provisional hosting hypothesis competes in this optional ranking.

## Self-check

- Expect **six records**: `launch/R1`, `launch/R2`, `reconnect/R1`,
  `navigation/R1`, `restore/R1`, and `hosting/R1`. The interrupted draft and
  overlap create no seventh record. R1 launch has one complete proposed
  disposition, 18 / 900, not 22 / 1100; its comparable baseline is 5 / 500.
- `launch/R2` is pending its scope approval and comparable baseline;
  `reconnect/R1` is provisional pending coverage, denominator and impact;
  `hosting/R1` is provisional pending a measured problem and evaluation scope.
  `restore/R1` needs its real mandatory work item and owner located. Revisit
  each when the named evidence arrives, and recheck launch if source coverage
  or the approved measure changes. If a source becomes unavailable, mark the
  affected evidence stale or unverified and request renewed access or evidence.
- All public summaries remain withheld until disclosure rules are approved and
  a reviewer checks redaction and difference disclosure. Missing release or
  source authorization instead leaves intake pending. Synthetic transport or
  recovery evidence does not establish real-platform behavior; real release,
  device, VPS and recovery checks require their own authorized evidence.
