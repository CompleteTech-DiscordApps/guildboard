# Operator tabletop: save timed out during restart

**Scope:** GB-T11.04.01.T1 · offline synthetic exercise · not a recovery-tool
availability or deployment claim

Use this tabletop when a client reports that a save timed out while a restart
was underway. A timeout after a possible durable commit is an unknown outcome;
it does not prove commit or rollback. Keep the original scoped operation
identity, digest and preconditions. Do not create a replacement identity or
replay the operation into a document.

## Operator decisions

1. Keep ordinary writes fenced while the affected state or recovery inventory
   is uncertain. Tell the reporter that the outcome is still being checked and
   avoid promising that the edit was saved or lost.
2. Ask the reporter only for a safe support reference, approximate UTC time,
   whether the client showed a timeout, and whether they can reconnect through
   the normal authorized client. Do not ask for tokens, cookies, operation IDs,
   board content, screenshots containing private content, database output or
   backup files in a customer-facing channel.
3. Route any receipt lookup, digest comparison, lineage comparison or recovery
   inventory to an authorized T4/T5/T11 reviewer through the restricted evidence
   path. The reviewer first verifies current session, membership freshness and
   scoped read authority, then performs the lookup and checks the serialized
   release fence before returning a result. A denied or unavailable read reveals
   no receipt or digest result and cannot settle the outcome.
4. A matching receipt from the verified serving inventory confirms acceptance
   in its original lineage even when recovery inventory is incomplete.
   A retired-lineage receipt confirms historical acceptance only.
   Rejoin the current document and validate its current lineage and state before
   reporting that state as saved. Never replay the old operation after restore.
5. Leave the outcome unknown if the lookup is denied or unavailable, or if
   the receipt is missing and you cannot prove full coverage for this operation.
   Preserve the original evidence and fence, stop reconciliation, and escalate
   to authorized T4/T5/T11 reviewers. A lookup that finds no receipt cannot
   by itself prove rollback.
6. Reopen writes only after authorized reviewers establish the current lineage,
   reconcile the affected state, and record the applicable recovery evidence.
   The tabletop itself cannot authorize reopening.

## Synthetic timelines

All names and timestamps below are invented. This table contains restricted
operator classifications and next steps; it is not customer-facing copy.
Customer updates must use the redacted guidance in the Evidence boundary
section below.

| UTC | Synthetic event | Operator classification and next step |
| --- | --- | --- |
| 09:00 | Client submits operation `op-a` in lineage `lin-a`; restart begins before the client receives an acknowledgment. | Commit status unknown. Keep `op-a`, its digest and preconditions; do not mint a new operation. |
| 09:02 | Despite gaps in recovery inventory, an authorized reviewer confirms current read access and recovers a matching receipt for `op-a` in the active `lin-a`. | Acceptance of `op-a` is confirmed. Rejoin and validate current `lin-a` state before saying the current document is saved. |
| 09:05 | In a separate exercise branch, scoped lookup is unavailable during restart recovery. | Still unknown. Do not infer rollback or retry with a new identity; keep the fence and escalate. |
| 09:12 | Another exercise branch has a matching receipt in retired `lin-a`, while the restored document is now `lin-b`. | Historical acceptance in `lin-a` only. Rejoin and validate `lin-b`; never replay `op-a` there. |
| 09:20 | An authorized lookup finds no receipt for `op-a` and disaster recovery inventory lacks proof of coverage for that operation. | Outcome unknown. Stop reconciliation, preserve restricted evidence, keep writes fenced and escalate to T4/T5/T11 reviewers. |

These rows are separate synthetic paths, not one incident sequence. See the
reproducible classifier in `tests/verification/test_t11_unknown_commit.py`.

## Evidence boundary

Customer-facing guidance may state that a save outcome is still being checked,
that the reporter should reconnect through the normal client when available,
and that an update will follow through the approved support channel. It must
not expose receipt existence, digest match, tenant or board identifiers,
lineage, revisions, backup coverage, internal evidence references or raw logs.

Restricted evidence may contain the minimum authorized synthetic or scoped
references needed to record authorization, lookup availability, receipt
lineage, inventory completeness, cut, current-state validation and reviewer
disposition. Restrict access and preserve audit records under the applicable
security and audit rules. Do not copy restricted evidence into the customer
update.

## Sources and limits

- Accepted T0 authority: `docs/workstreams/T0.md` § “T0.01 system boundaries”
  and `docs/specifications/GB-T0-S1-system-contract.md` §§ 3 and 5–6. A receipt
  lookup and its result are protected reads; a timeout is unknown; retries keep
  the original identity and preconditions; retired-lineage receipts do not
  assert active document state.
- T5 persistence/recovery: `docs/workstreams/T5.md` § “GB-T5.S1 persistence and
  recovery specification” and `docs/specifications/GB-T5-S1-persistence-recovery-contract.md`.
  The contract is a documented specification; its runtime durability and real
  restore behavior are not proven by this tabletop.
- T11 operations rules: `docs/specifications/GB-T11-S1-sre-operations-contract.md`
  § “Indicators and alert evaluation” and § “Independent backup and restore
  acceptance”. A matching receipt settles one operation. Incomplete inventory
  still prevents verification of the recovery point.

This is a synthetic offline tabletop and classifier. It does not establish
behavior on Discord, a database, a browser, a server or deployed recovery tooling.
