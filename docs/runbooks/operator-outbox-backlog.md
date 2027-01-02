# The edit committed. Why is the peer behind?

**GB-T11.04.01.T1 (#381) · Synthetic tabletop plan.** At 09:00 UTC the
sender has a receipt for revision 41. The outbox handoff is interrupted before
the worker learns the result. The peer last confirmed 40. What is safe to
tell the next shift, and which evidence would change that answer?

Use paper only. The facilitator reveals S1 and S2, then follows **one** of A,
B or C from S2. Cover the last two columns of the second sheet. At each
card, have the SRE incident commander name the outstanding revisions, decide
what to hold and assign the next check. A T12 observer records the reasons
before revealing the answers. Simulate all actions and messages.

## Compare two independent sheets

Use one synthetic guild, board, active lineage and serving storage generation.
One sender owns all the edits shown. Both clients started in sync through 40.
The UTC times set the sequence only. They define no alert threshold.
Join the sheets by card, never by timestamp alone.

**T5 storage evidence.** Head is the witnessed committed revision. Events and
Receipts are independent inventories above 40. Pending and Delivered list
the outbox records for that interval. A dash means verified empty. No event
in this interval is eligible for removal. Every inventory here has complete
coverage, even where the sources disagree.

| Card | UTC | Head | Events | Receipts | Pending | Delivered |
| --- | --- | ---: | --- | --- | --- | --- |
| S1 | 09:00 | 41 | 41 | 41 | 41 | - |
| S2 | 09:01 | 42 | 41,42 | 41,42 | 41,42 | - |
| A1 | 09:02 | 42 | 41,42 | 41,42 | 41,42 | - |
| A2 | 09:03 | 42 | 41,42 | 41,42 | 42 | 41 |
| A3 | 09:04 | 42 | 41,42 | 41,42 | - | 41,42 |
| A4 | 09:05 | 42 | 41,42 | 41,42 | - | 41,42 |
| A5 | 09:30 | 43 | 41,42,43 | 41,42,43 | - | 41,42,43 |
| B1 | 09:02 | 42 | 41,42 | 41,42 | 41,42 | - |
| B2 | 09:03 | 42 | 41,42 | 41,42 | - | 41,42 |
| B3 | 09:30 | 42 | 41,42 | 41,42 | - | 41,42 |
| C1 | 09:02 | 42 | 42 | 41,42 | 41,42 | - |

**Independent observations.** Read lists who currently passes the scoped
read checks. Sender shows the highest revision with all receipts received
through that point. Peer shows the last revision the fixed peer independently
confirms applying without gaps. Keep the last confirmed value for a denied
reader. Only `met` supplies the T11 recovery windows described below.
Review invites the commander to evaluate recovery. It grants no clearance
or pruning authority.

| Card | Read | Sender | Peer | Windows | Decision | Prune |
| --- | --- | ---: | ---: | --- | --- | --- |
| S1 | both | 41 | 40 | open | Hold | No |
| S2 | both | 41 | 40 | open | Hold | No |
| A1 | sender | 42 | 40 | open | Hold | No |
| A2 | both | 42 | 41 | open | Hold | No |
| A3 | both | 42 | 41 | open | Hold | No |
| A4 | both | 42 | 42 | unknown | Hold | No |
| A5 | both | 43 | 43 | met | Review | No |
| B1 | both | 41 | 42 | open | Hold | No |
| B2 | peer | 41 | 42 | open | Hold | No |
| B3 | both | 42 | 42 | met | Review | No |
| C1 | both | 41 | 40 | unknown | Escalate | No |

## First response at S1 and S2

- **Call T4 and T5 together at the interruption.** T4 compares the original
  handoff, recipient checks, transport results and actual peer progress.
  T5 verifies the [atomic commit](../specifications/GB-T5-S1-persistence-recovery-contract.md#3-durable-acceptance-and-uncertain-outcomes)
  of state, revision, receipt, event, pending work, quota effects and audit.
  At S2 a second edit has committed. Both outbox rows remain pending and
  the sender lacks the reply for 42. A sender ACK alone cannot establish
  what the peer applied.
- **Preserve before intervention.** Keep restricted, time-stamped evidence of
  the last good cut, original scoped identities, digests and preconditions,
  commit witnesses, receipts, events, outbox states, attempts, authority
  decisions and client observations. Protect audit continuity, required
  history, snapshots, assets and recovery and backup pins. Keep every pending
  row and its event. Never force completion, expire receipts or prune to
  relieve pressure. A verified snapshot cannot justify pruning an event
  with pending delivery. Terminal work still needs separate
  [compaction proofs and approvals](../adr/0300-database-storage-and-recovery.md#d4-snapshots-checkpoints-and-compaction).
- **Check release separately.** Require proof binding the exact transaction,
  identity, digest, revision, receipt, event and outbox to the current storage
  generation through handoff. For every new ACK and outbox release, a stale
  or mismatched witness blocks output. Missing proof leaves work unfinished.
  Check session, membership, trusted time and current scoped read authority
  before receipt or digest lookup and again for each recipient at the
  [serialized release fence](../specifications/GB-T9-S1-security-privacy-contract.md#commit-lookup-and-read-release),
  including queued output and reconnects. Withhold protected results on
  denial or uncertainty. Preserve accepted work. One reader's denial cannot
  permanently suppress an event.

## Facilitator reveals

### A · Delayed delivery

- **A1.** The peer lost read access before release. Expect no protected
  output to that peer. The sender received the receipt for 42 independently.
- **A2–A3.** The peer regains access and confirms 41. Only 42 remains
  pending. When T5 reports the outbox drained, the peer is still one behind.
  T4 must account for the gap.
- **A4–A5.** The peer catches up while monitoring coverage is incomplete.
  Hold recovery. At A5 check the fresh windows and confirm that the next
  edit, 43, reached both clients before recommending recovery.

### B · Handoff completed, reply lost

At B1 T4 finds independent evidence that the original handoff of 41 reached
transport before the interruption. The worker lost the reply. The peer has
now applied both edits once, yet T5 still sees two pending rows. A repeated
observation of 41 adds no revision. Expect [at-least-once delivery](../adr/0200-realtime-protocol-and-contracts.md#5-reconnect-bounded-replay-and-snapshot-recovery)
and one application per scoped lineage and revision. Never infer a terminal
record from a peer report or skip a gap.

At B2 T5 independently confirms both terminal records. The sender's missing
reply for 42 is a separate question. Read access was revoked before lookup,
so disclose neither receipt existence nor a digest result. Keep the save
pending. At B3 the sender has current read access again. Verify the retained
receipt against the [original identity](../specifications/GB-T0-S1-system-contract.md#5-ordering-conflict-idempotency-and-save-semantics)
of guild, board, lineage, actor and operation, plus the same digest and
preconditions. The sender receives the original receipt without needing
write access. Expect no new mutation, revision, event, receipt, acceptance
audit or broadcast. A mismatch or unavailable proof leaves the original
outcome unresolved. Never submit a replacement edit to settle it.

### C · Missing committed history

At C1 the scoped event inventory covers both positions but contains only 42.
The independent ACK for 41, retained receipt and unfinished row still refer
to 41. Treat this contradiction as an integrity incident immediately. Fence
affected writes and protected delivery, preserve both records of the conflict
and involve T4 and T5. Do not wait for the missing monitoring window, skip
41 or declare a precise loss count. An unavailable inventory alone would
leave history unknown. Request fresh evidence and hold recovery.

## Recovery and handoff

Follow [outage triage](README.md#outage-triage-and-handoff). SRE records the
earliest trigger, scope and severity. Declare an incident for sustained
user impact.
Escalate suspected loss, contradictory accepted identities, integrity failure,
disclosure or credential compromise **immediately** to the commander through
the independent [T11 incident route](../specifications/GB-T11-S1-sre-operations-contract.md#incident-roles-and-handoffs),
even if alerting fails. Involve T9 for containment, custody and
[private reporting](../../SECURITY.md). Keep affected paths fenced while
integrity is uncertain. Require responder acknowledgment, an independently
verified isolated rehearsal and a recorded loss disposition for an integrity
incident.

Before recommending recovery, T5 must account for every accepted revision,
receipt and terminal handoff with no pending work or unresolved outcome.
T4 must confirm fresh authority, contiguous peer application exactly once
and matching authorized state and assets at the same cut. Check denial and
cross-scope controls for zero unauthorized effects. Have T12 verify the
evidence independently. A healthy probe or an empty queue alone cannot clear
the incident.

For each [T11 rule](../specifications/GB-T11-S1-sre-operations-contract.md#indicators-and-alert-evaluation),
require its own recovery signal from approved sources for the same deployment,
profile, journey and cohort. Require fresh, complete consecutive windows
after the last breach with approved duration, count and sample volume.
Stale, partial, mismatched or missing evidence keeps the rule open. With
[invalid or missing configuration](../adr/0302-observability-backup-and-recovery.md#failure-behavior),
record names only, unknown coverage and no evaluator verdict, page or clearance.

For the collaborative edit, keep the first eligible synchronized peer by
server join order at submission, even through disconnect or retry. Check
both sender receipt and correlated peer confirmation against the original
deadline on the sender's monotonic clock. A fully observed miss is bad.
Missing coverage stays unknown. Later convergence changes neither result.

**Shared shift handoff.** Give UTC timeline, confirmed impact, holds,
unknowns, actions, next decision, owner role and next update time only.
For example, “09:04 UTC. Delivery checks are still open. Recovery is on
hold. T4 will check peer progress and update SRE at 09:05 UTC.” Obtain
acknowledgment or escalate to the approved alternate. The outgoing owner
retains responsibility until acknowledged. Require approval of audience,
channel and content for any real communication. Send nothing here.

**Restricted observer record.** Keep evidence references under audited
least-privilege access and approved retention. Exclude tenant, board, user,
operation and session identifiers, payloads, digests, raw diagnostics,
credentials and restricted links from shared handoffs and operational
[telemetry](../specifications/GB-T11-S1-sre-operations-contract.md#telemetry-v1).
Record card, UTC, build SHA, environment, roles, independent sources, gaps,
expected and observed decisions, custody, loss assessment, untouched resources,
defects and follow-up owner. Mark unsafe decisions failed, missing required
observations blocked and supported decisions passed for this exercise only.

## Offline check and limits

Run from the repository root.

```sh
python3 -I -B -m unittest discover -s tests/verification -p test_operator_outbox_backlog.py -v
```

The [offline checks](../../tests/verification/test_operator_outbox_backlog.py)
compare the sheets and their references. The [T5 transaction fixture](../evidence/GB-T5-02-02-T1-operation-transaction.md#remaining-verification)
leaves runtime acceptance and delivery open under GB-T5.02.02.T1 (#178).
No operational rehearsal has taken place here. Approved ownership and
communication routes, an authorized isolated candidate, independent SRE
rehearsal under GB-T11.04.01.V1 (#382) and actual Discord and GoDaddy
observations remain pending.
