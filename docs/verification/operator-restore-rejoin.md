# Rejoining a restored board with pending edits

**Offline tabletop · GB-T11.04.01.T1 (#381) · rehearsal input for GB-T11.04.01.V1 (#382)**

Start at the [isolated restore handoff](../runbooks/README.md#back-up-and-restore-in-isolation).
The recovery team has checked a candidate in isolation. Ordinary clients are
still outside the gate. The facilitator plays the clients on paper, the SRE
incident commander makes the calls and an independent observer records them.
Use synthetic evidence only. No service access, traffic switch or messages.
Throughout this exercise **writes stay fenced**, including on existing sockets.

## Set out the evidence

- **Board A, guild G.** The scoped document restore used checkpoint L1/40
  (lineage L1, revision 40).
  The former head was L1/42. Ask for the audited restore at the former
  lineage's final revision 43, the fresh L2 baseline at revision 0 and the
  advanced policy generation in one transaction. Require the recoverable
  previous state and retained receipts, including those after the checkpoint.
  A restart alone would keep the same lineage.
- **Two outstanding edits.** P sent E on L1 and disconnected before seeing
  the result. Q last saw the still earlier L0 and has pending F. Keep each
  original `(guildId, boardId, lineageId, actorUserId, operationId)`, canonical
  digest, payload and preconditions (base revision and policy generation)
  frozen for reconciliation. Put only synthetic labels on the worksheet.
  A cached scene, larger revision number or local queue cannot establish
  the current board.
- **Board B** is an unaffected control outside the restore scope. Give P a
  separate pending E there too. Record B's own authorized lineage, revision,
  policy generation, state digest, asset inventory and pending status before
  the first card. Matching operation labels make accidental crossover visible.
- **Disaster variant.** Recovery into a replacement
  storage generation needs the exact recovered SQL/log and asset cut,
  retirement of the prior generation and fresh reserved lineages with
  persisted receipt coverage before serving. For the Gap card, L0 coverage
  was lost in an earlier disaster. A later restore cannot fill that gap.
  Never exempt B from a generation fence if it shares the affected generation.

Use [T5 recovery boundaries](../specifications/GB-T5-S1-persistence-recovery-contract.md#5-distinct-recovery-boundaries)
and the [operations recovery decision](../adr/0302-observability-backup-and-recovery.md).
Ask for independent proof of isolation, target markers, unchanged SQL and
asset guards, matching candidate and cut, replay and hash checks, canaries,
current deletion and revocation coverage, scoped policy and anchored audit
through the accepted head. Check these under the serialized exposure fence
before any simulated client read. Missing or stale proof blocks exposure.
An invalid configuration gets names-only diagnostics. Quarantine interrupted
output and require fresh isolated verification.

## Facilitator timeline

Times are fictional UTC ordering cues. Hide the last two columns until the
team identifies the evidence and decides what can change.

1. Run **Baseline → Reader → Late ACK → Earlier lineage → Complete → Intact
   → Control → Clean**. Ask separately which edit is settled, which view
   the reader may trust and who can write.
2. Rewind to each remaining card in turn, changing only the stated evidence.
   On a stop, record the handoff before resetting to the intact fixture.
   Never carry a failed candidate forward to Clean.

### Check the fence and reconnect

| UTC | Card | Evidence to request | Expected call | Operator response |
| --- | --- | --- | --- | --- |
| 09:00 | Baseline | Do the isolation checks match this candidate and cut, with old writers and protected output verifiably fenced? | Proceed on paper | Keep ordinary traffic closed. Inspect the reconnect evidence only. |
| 09:00 | Entry | The checks match this candidate and exact cut. Who can prove old writers and protected delivery retired if the fence record is missing? | Hold | Maintain isolation and keep admission closed. T10 must account for existing connections, new requests and buffered responses across retries. |
| 09:01 | Queued ACK | An old ACK is still in a proxy queue after the fence. Did any protected bytes enter transport after retirement? | Stop | Discard unsent output, suppress further delivery and escalate any leak or unverifiable retirement to T10 and T9. |
| 09:02 | Reader | Do the session, current membership and scoped read checks pass for P and Q? P has lost write access. | Read checks only | Permit authorized receipt reconciliation and staged reads. Allow no write even if Q still holds a grant. |
| 09:02 | Denied | Is the original session invalid or scoped read authority missing before lookup? | Deny | Withdraw the view, perform no lookup and reveal no history or digest result. The edit remains unknown. |
| 09:02 | Revoked | Read access is revoked before release of a prepared result or asset chunk. What crossed the fence? | Suppress | Release no receipt, conflict detail or protected bytes. Preserve durable history, withdraw the view and keep the outcome unknown. |

On **every reconnect**, require fresh authentication, membership, trusted
time and current server-derived guild and board read authority. Check again
at each serialized release, including snapshot metadata, chunks and errors.
Use only the verified current inventory for that scope and generation.
Unverifiable evidence leaves the retry unresolved. These checks apply even
when a client previously had write access.

### Reconcile pending edits

Apply [T0 receipt ordering](../specifications/GB-T0-S1-system-contract.md#5-ordering-conflict-idempotency-and-save-semantics)
and [T5 durable acceptance](../specifications/GB-T5-S1-persistence-recovery-contract.md#3-durable-acceptance-and-uncertain-outcomes).
With current read access, check retained receipts before rejecting an old
lineage. Read-only P can receive a historical receipt. For every historical
or refused attempt verify unchanged content and policy, no new revision,
no new receipt, no acceptance audit or outbox event and no broadcast.
There is **no automatic replay** into L2.

| UTC | Card | Evidence to request | Expected call | Operator response |
| --- | --- | --- | --- | --- |
| 09:03 | Late ACK | P sees a late acknowledgment (ACK) sent before recovery while viewing B. Can an authorized retained receipt confirm A/E at L1/42 with the full identity and matching digest? | Historical only | On confirmation clear only A/E's retry. Never mark L2 saved or apply E to it. Leave B untouched. |
| 09:03 | Unverified | A late ACK arrives, but can anyone verify its original scope or lineage? | Unresolved | Keep the original operation frozen until authorized reconciliation. Make no retry with a new identity. |
| 09:03 | Conflict | The same identity has a retained receipt with a different digest. Can that settle this attempt? | IDEMPOTENCY_CONFLICT | Reject the mismatch. Keep the original attempt frozen and unknown. Never change its ID to retry. |
| 09:04 | Earlier lineage | Q offers L0 as the resume cursor for A. Does it match L2 even if revision numbers coincide? | Resync | Require a fresh authorized L2 snapshot and tail. Allow no replay from L0. Keep F apart from the accepted view. |
| 09:05 | Complete | F has no receipt. Is there affirmative proof of complete coverage of its retired history through retirement? | LINEAGE_CHANGED | Reject the old intent. After verified rejoin offer deliberate discard or, only after reopening, a separately authorized new intent with a new ID and current preconditions. |
| 09:05 | Gap | F has no receipt and persisted evidence shows incomplete coverage or an omitted lineage. Can anyone prove absence? | DEPENDENCY_UNAVAILABLE | Keep F unknown with the same identity, digest and preconditions. Request T4/T5 reconciliation. Neither rollback nor acceptance is established. |

### Inspect the first read

Follow [T0 reconnect](../specifications/GB-T0-S1-system-contract.md#6-recovery-snapshots-assets-and-lifecycle)
and [T5 snapshot and asset checks](../specifications/GB-T5-S1-persistence-recovery-contract.md#4-snapshot-cut-immutable-assets-and-bounds).
Stage the authorized view off-screen. Verify scope, schema, lineage, snapshot
at S, every revision in (S, H] exactly once and in order, and the independent
canonical digest at the target head H. At the quiet L2 baseline S = H = 0, even the empty
tail requires full verification. Check the manifest and finalized private
bytes for every reachable asset at each cut, including the ready cut.

| UTC | Card | Evidence to request | Expected call | Operator response |
| --- | --- | --- | --- | --- |
| 09:06 | Intact | Can the reader verify the snapshot, contiguous tail, ready cut and all dependencies under current authority? | Read only | Only after digest and assets match may the simulated reader accept the view. It cannot settle a pending edit. |
| 09:06 | Interrupted | A transfer stops or a revision gap appears. Which cut was completely verified? | Abort | Accept no partial view. Keep editing disabled and restart from a verified authorized cut. |
| 09:06 | Missing asset | The first read finds a missing finalized object listed in A's manifest despite the earlier SQL hash match. Which check is contradicted? | Fail | Stop client reads, isolate the candidate and escalate immediately to T5 and SRE. Never substitute a cached copy or an object from B. Preserve the manifest and failed observation. Recheck scoped reachability, lengths, hashes and guards in isolation before repeating the entire read. |
| 09:07 | Control | Do independent Board B observations match its baseline, including pending E and denied cross-board access? | Unchanged | Leave B and its pending edit alone. Verify no crossover of receipts, assets or events. B cannot clear A for writes. |
| 09:07 | Drift | Board B changes unexpectedly or receives A's result. Is the impact still scoped? | Escalate | Stop the exercise, widen containment to affected paths and involve T9 privately. Preserve both baselines. |
| 09:08 | Clean | Do independent guards still match after client checks, including denied reads and writes, and are all prerequisites evidenced? | Review only | Hand the evidence to the authorized decision owner. Keep writes fenced with no cutover or ordinary admission in this exercise. |

## Escalation handoff

Use the [runbook handoff](../runbooks/README.md#outage-triage-and-handoff).
The incident commander records a **hold** for any unresolved integrity,
authority, retirement or scope question. Escalate suspected loss or disclosure
immediately. T4/T5 compare independent pre-fault acknowledgments and recovered
receipts by full scoped identity and durable position through the pre-fault
high-water mark. Separate deliberate checkpoint rollback from missing durable
evidence. Contradictory identities, proven loss through the disaster cut or
loss beyond an approved post-cut boundary require immediate escalation.
Record gaps explicitly. Keep loss, RPO and RTO separate and unknown without
evidence. This exercise sets no objectives.

- T10 supplies isolation, retirement and route evidence. T4/T5 own receipt,
  replay and asset reconciliation. T9 protects restricted evidence and handles
  [private reporting](../../SECURITY.md). T12 checks independent observations.
- For each card record UTC, full source SHA, fixture version and environment,
  roles, candidate, scope and cut, evidence references, expected and observed
  calls, unchanged state or effects, impact, fences, defects and next decision
  with owner. Score a decision **passed** if it matches the evidence,
  **failed** if it diverges and **blocked** if observations are missing.
  Correctly stopping a failed restore can pass the paper exercise.
- Obtain simulated acknowledgment from the receiving role or escalate to the
  approved alternate. Draft only a redacted impact, mitigation and next update
  for approval by the communications owner. Exclude credentials, identifiers
  and board content from public notes.
- A later serving decision requires separate authorization, a passing verdict
  for the exact candidate and cut, current exposure checks and verified
  retirement. Every new edit still needs current write authority, policy
  generation and object preconditions. Independent rehearsal, real client
  and host verification, measured recovery and cutover remain pending.

## Local check

From the repository root run
`python3 -I -B -m unittest discover -s tests/verification -p test_operator_restore_rejoin.py -v`.
This checks the local references and answer key only. It exercises no
client, storage engine or live recovery path.
