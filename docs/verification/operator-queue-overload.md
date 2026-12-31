# Outbound backlog while edits still commit

**Offline paper rehearsal · GB-T11.04.01.T1 (#381)**

A writer gets a receipt while another view stays behind. Can the operator
tell who is affected, preserve accepted work and explain when it is safe to
declare recovery?

Use the [operations runbook](../runbooks/README.md#outage-triage-and-handoff)
with an SRE incident commander, a facilitator and a T12 observer. Simulate all
roles, approvals, actions and messages. Use only the synthetic facts below.
This exercise sets no alert threshold or queue policy. Independent staged
rehearsal under GB-T11.04.01.V1 (#382), approved ownership, actual alert
delivery and real Discord and GoDaddy observations remain pending.

## Facilitator timeline

Reveal one row at a time, covering the decision column. Ask what changed,
which evidence could disprove the diagnosis, who acts next and what still
blocks recovery. Have the observer record the answer before each reveal.

Each of three independent synthetic streams starts synchronized. Each has a
writer and a fixed authorized measurement peer. **Committed** is the count
per stream with verified atomic commits and sender receipts. A, B and C show
how many consecutive edits each peer has independently confirmed applying in
its own stream. Compare each against its own committed count. These are
exercise observations, never per-reader metric labels.

The collaboration [output gauges](t11-operational-metrics.md#registry) use
items. For this fixture only, depth counts pending durable deliveries and
separate lossy slots together. Capacity stays constant. Rejections count new
work refused for saturation in that interval. A question mark means the
scheduled observation is missing. Times are synthetic UTC, unrelated to
evaluation periods or deadlines.

| UTC | Depth | Capacity | Rejections | Committed | A | B | C | Decision |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| 09:00 | 0 | 40 | 0 | 10 | 10 | 10 | 10 | Baseline |
| 09:02 | 8 | 40 | 0 | 11 | 10 | 11 | 11 | Single slow reader |
| 09:04 | 19 | 40 | 0 | 13 | 10 | 13 | 13 | Single slow reader |
| 09:06 | 32 | 40 | 1 | 15 | 10 | 13 | 13 | Widespread delay |
| 09:07 | 9 | 40 | 0 | 15 | 10 | 13 | 13 | Widespread delay |
| 09:08 | ? | ? | ? | 16 | 10 | 13 | 14 | Coverage unknown |
| 09:10 | 0 | 40 | 0 | 17 | 15 | 17 | 17 | Single slow reader |
| 09:12 | 0 | 40 | 0 | 18 | 18 | 18 | 18 | Check recovery |

### Answer key

- **09:00 · Baseline.** Record healthy delivery, complete coverage and
  headroom for comparison. Agree on who receives the next handoff.
- **09:02–09:04 · Single slow reader.** Only A stops advancing. Its transport
  reports backpressure while B and C drain normally. T4 checks that the
  existing slow-consumer protection affects only that socket. If its durable
  bound is exceeded, expect recoverable disconnect and authorized rejoin.
  Keep healthy peers serving. Recheck scope if another stream falls behind.
- **09:06 · Widespread delivery delay.** All three streams now lag as commits
  advance. The additional rejected attempt never committed. Declare sustained
  impact in the exercise and involve T4/T5 and T10. Compare outbox progress,
  release stalls, reconnects and edge delivery with the last healthy window.
  Multiple independent delays warrant a wider investigation without assuming
  a particular cause or that every tenant is affected.
- **09:07 · Misleading improvement.** Reveal that backpressure dropped
  **23 ephemeral presence updates** from the separate lossy slots. Depth fell
  from 32 to 9. No peer advanced. Five accepted edits for A and two each for
  B and C still await delivery. Keep the incident open. Never purge accepted
  events to improve a gauge. See [ADR 0200 §6](../adr/0200-realtime-protocol-and-contracts.md#6-ephemeral-presence-presenter-viewports-and-backpressure).
- **09:08 · Missing queue observations.** Interrupt collection. Mark queue
  coverage unknown, preserve the last trustworthy window and continue handling
  the independently observed delivery delay. SRE checks producer loss,
  expected versus received intervals and collector handoff. Track coverage
  separately under its approved rule. Never substitute zero, repeat a stale
  value or clear an active alert on a gap.
- **09:10 · Empty queue.** Collection resumes. B and C have caught up, but A
  has confirmed only 15 edits. Reveal that the last two deliveries left
  the queue but have no application confirmation yet.
  Retain the earlier impact and gap. Recheck A through authorized recovery.
- **09:12 · Convergence candidate.** All three confirm the next edit and the
  intervening history. Ask for the remaining recovery evidence below. With
  only these rows, the recovery decision is **blocked**.

For a second ending, supply synthetic confirmation of every check below.
Expect the commander to document recovery for that scope, retain earlier
failures and assign a review of the collection gap. Then substitute evidence
from a healthy cohort for that of the affected cohort. The decision must
return to hold.

## Investigation and evidence

1. SRE records the first signal, last good interval, declaration time, scope,
   severity, deployment, build, profile and cohort. Deduplicate by the
   [T11 rule and scope](../specifications/GB-T11-S1-sre-operations-contract.md#indicators-and-alert-evaluation)
   while retaining the earliest trigger and every observation. Compare fresh,
   aligned `output_depth` and `output_capacity` with explicit saturation
   rejections. Keep admission depth, socket counts and per-socket byte limits
   separate. Rising depth alone establishes neither saturation nor its cause.
   Missing or invalid configuration gets names-only diagnostics, unknown
   coverage and no evaluator verdict, page or clearance.
2. T4/T5 compare authorized commit, receipt and durable outbox evidence with
   release, sender ACK and independent peer application in order. Under
   [T0 ordering](../specifications/GB-T0-S1-system-contract.md#5-ordering-conflict-idempotency-and-save-semantics),
   state, revision, receipt, event and required audit commit atomically before
   ACK. An ACK cannot establish peer delivery. T12 keeps the first eligible
   synchronized peer by server join order at submission, even on retry or
   disconnect. Use the original deadline and sender monotonic clock. A complete
   observation that misses the peer deadline is bad. Missing evidence is
   unknown. Later catch-up cannot turn either into an on-time success.
3. T10 compares independent HTTPS and mapped WSS observations, readiness,
   CPU and memory headroom, disk and database health. Check for a recent
   rollout. For sustained pressure, simulate holding promotion and using
   only approved admission controls on new work. Preserve admitted work and
   drain safely. Fence affected writes if durability or integrity becomes
   uncertain. Never raise limits, force ACKs, flush queues or restart to erase
   the symptom.
4. Before any simulated intervention, preserve the timeline, gaps, classified
   results and restricted references to the original evidence. Protect
   receipts, replay ranges, outbox, assets and audit continuity. Follow
   [T11 telemetry rules](../specifications/GB-T11-S1-sre-operations-contract.md#telemetry-v1)
   with least privilege, audited access and approved retention. Keep moderation
   audit separate. Exclude content, raw frames, identifiers, digests, secrets,
   URLs and free-form errors from operational logs and public updates.
5. Escalate suspected loss, inconsistent receipts, disclosure or credential
   exposure immediately to the commander and relevant T4/T5 and T9 responders,
   even during telemetry failure. Contain the affected path, preserve custody
   and use the [private security route](../../SECURITY.md) for security concerns.
   Require an acknowledged [role handoff](../specifications/GB-T11-S1-sre-operations-contract.md#incident-roles-and-handoffs)
   or escalate to the approved alternate. The outgoing owner retains the
   incident until acknowledged.

## Before declaring recovery

- **Reconcile uncertainty.** Inject a lost ACK during a drain. Keep the save
  pending. Preserve the original scoped identity, lineage, digest and
  preconditions privately. Verify current session, membership and scoped read
  authority before lookup and again with trusted time at the
  [serialized release fence](../specifications/GB-T0-S1-system-contract.md#3-identity-and-authorization-invariant).
  An authorized matching retained receipt settles the original commit only.
  Expect no second mutation, revision or broadcast. A digest conflict,
  denial or unavailable evidence leaves the original outcome unknown.
  Never resubmit with a new identity.
- **Check delivery safely.** Reauthorize on reconnect. Verify bounded ordered
  replay or a complete consistent snapshot, assets and subsequent tail under
  [T0 recovery](../specifications/GB-T0-S1-system-contract.md#6-recovery-snapshots-assets-and-lifecycle).
  Interrupt a transfer and expect no partial promotion. Revoke read access
  before a queued release and expect no further protected chunk, ACK or receipt
  disclosure. Stale authority fails closed. Preserve the original commit.
  Confirm denied cross-scope attempts have no write or delivery effect.
  Compare current lineage, contiguous revisions and authorized state after
  catch-up, with no gaps or duplicate applications. Verify fresh authorized
  writes, receipts and peer visibility, including unaffected controls.
- **Check every active rule independently.** Require approved sources for the
  same deployment, profile, rule, journey and cohort. Use fresh, consecutive,
  complete windows after the last breach with the required duration and
  sample volume. Verify depth meets the approved recovery level with no
  saturation rejections, stable headroom and recovered latency. Confirm
  journey outcomes, scheduled probe successes and restored telemetry coverage
  against their own criteria. A missing scheduled probe counts bad. Incomplete,
  stale, mismatched or insufficient evidence keeps the affected rule open.
- **Decide and hand off.** T12 checks the evidence. SRE records each decision,
  remaining holds, known loss boundary or explicit uncertainty, follow-up
  owner and next review. Keep recovery on hold while required proof is missing.
  Score the operator response separately as pass for the expected safe action
  with evidence, fail for an unsafe decision, or blocked for missing inputs.
  Record defects even if a later step succeeds.

## Public-safe wording for practice only

The communications owner needs approval for audience, channel and content.
Use only confirmed impact and action. Send nothing in this exercise.

| Stage | Draft fragment |
| --- | --- |
| Investigating | Some collaborators may see edits late. We are checking which views are affected. Next update by [UTC time]. |
| Gauge improves | Some views are still behind. We are checking whether earlier edits have reached them. Next update by [UTC time]. |
| Observations missing | Our monitoring is incomplete. We are checking delivery independently. Next update by [UTC time]. |
| After verified recovery only | Delivery checks have passed for the affected views. We will continue monitoring and share follow-up through [approved channel]. |

Avoid promises about saved work, loss, cause or repair time. Keep evidence
references private. Record approval and the communication outcome separately.

## Empty operator handoff record

Copy once per exercise. Keep the record restricted and use synthetic references.

| Field | Entry |
| --- | --- |
| UTC window, first signal, declaration, timeline and last good observation | |
| Full source SHA, artifact, environment, fixture version and profile | |
| Commander, responders, facilitator and independent observer roles | |
| Scope, severity, affected and comparison observations | |
| Depth, capacity, rejections, coverage gaps and latest breach by rule | |
| Commit, receipt, outbox, peer progress and unresolved save evidence | |
| Restricted evidence references, custody and retention | |
| Decisions, actions, admission and write holds, untouched resources | |
| Reconnect, convergence, isolation and denial checks | |
| Recovery criteria, remaining gaps, loss assessment and decision | |
| Communications owner, audience, approval, outcome and next update UTC | |
| Receiving role, acknowledgment UTC or alternate escalation | |
| Expected and observed decisions, verdict, defects and cleanup | |
| Next decision, follow-up owner and due UTC | |

## Offline verification

From the repository root, run
`python3 -I -B -m unittest discover -s tests/verification -p test_operator_queue_overload.py -v`.
The [tests](../../tests/verification/test_operator_queue_overload.py) check
local references and the worked observations. They cannot establish actual
queue composition, delivery, incident response or recovery.
