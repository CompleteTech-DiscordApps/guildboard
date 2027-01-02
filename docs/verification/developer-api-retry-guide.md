# When a board edit times out

**GB-T13.01.02.T1 · Synthetic offline exercise for client developers**

The HTTP request to change a label to “Agenda” times out. After the board
socket reconnects, the label reads “Agenda”. **Keep the save unresolved.**
Another writer could have used the same label. Reconcile the original
operation under fresh read access and check which lineage its receipt
belongs to. A lineage is the board's revision history between restores.

This companion to the [Discord developer guide](../discord-developer-guide.md#discord-http-wss-contract)
uses the [T8 offline fixture](../workstreams/T8.md#gb-t8s1-transport-contract-candidate).
Only `command` and `reply` below are wire objects. The surrounding fields are
exercise notes. `saved` means this result justifies a saved announcement for
the displayed board. `keepRetry` means retain the original unresolved edit
in memory, even when retry is unavailable.

<a id="board-command-retry"></a>
## 1. Freeze the edit before sending it

The server verifies the guild and actor. Their IDs stay outside `CommandV1`.
The client submits one synthetic `fixture.set-label` edit at revision 41.

```json
{
  "transport": "HTTP",
  "verified": {"guildId": "71", "actorUserId": "23"},
  "command": {
    "version": 1,
    "requestId": "10000000-0000-4000-8000-000000000001",
    "operationId": "a0000000-0000-4000-8000-000000000001",
    "boardId": "b0000000-0000-4000-8000-000000000001",
    "lineageId": "c0000000-0000-4000-8000-000000000001",
    "baseRevision": "41",
    "expectedPolicyGeneration": "7",
    "kind": "fixture.set-label",
    "payload": {"label": "Agenda"}
  },
  "observation": "timeout", "saved": false, "keepRetry": true
}
```

A timeout, disconnect or lost acknowledgement leaves the commit **unknown**.
The server may have committed the state, revision, receipt, event, outbox
and required audit together before the reply was lost. It needs a durable
commit witness before acknowledging a new write. Never infer rollback or
generate another `operationId` to force a reply.

## 2. Refresh access and retry on the board socket

Under [ADR 0120 §1](../adr/0120-api-and-bot.md), every connection checks
the exact Origin and single `guildboard.v1` subprotocol. The `101` upgrade
precedes authentication. The closed `AuthV1` first message must arrive
within 10 seconds and fit in 4 KiB across fragments. Authenticate the
session and verify current membership, channel and scoped board read
before binding, joining, dispatching commands or delivering protected data.
Repeat on reconnect. A changed session binding needs a new connection.

In this example the server refreshes membership evidence and confirms read
access for the same installation, guild, board and actor. Write access has
expired. After authorized resync, the user selects **Retry save**. Allow
only one outstanding command on this socket. Keep the original lineage
even if a restore has changed the active one.

```json
{
  "transport": "WSS",
  "verified": {"guildId": "71", "actorUserId": "23"},
  "read": true, "write": false,
  "command": {
    "version": 1,
    "requestId": "10000000-0000-4000-8000-000000000002",
    "operationId": "a0000000-0000-4000-8000-000000000001",
    "boardId": "b0000000-0000-4000-8000-000000000001",
    "lineageId": "c0000000-0000-4000-8000-000000000001",
    "baseRevision": "41",
    "expectedPolicyGeneration": "7",
    "kind": "fixture.set-label",
    "payload": {"label": "Agenda"}
  },
  "observation": "pending", "saved": false, "keepRetry": true
}
```

| What the server compares | Rule across HTTP and WSS |
| --- | --- |
| Attempt | The transport and `requestId` may change. A rejection carries its own fresh server request ID. |
| Operation key | Preserve `(guildId, boardId, lineageId, actorUserId, operationId)`. Never move the retry to another scope. |
| Semantic digest | Freeze `version`, `kind`, `payload`, `lineageId`, `baseRevision` and `expectedPolicyGeneration`. The server hashes their canonical representation, excluding `requestId`. Never substitute the latest revision or policy. |

Both transports use the same command service. Under the board and policy
lock, it rechecks the session, trusted time, membership and scoped read
**before lookup**. It verifies the current receipt inventory and compares
the key and digest **before** checking active lineage or write permission.
It checks read access again at each protected release, ordered against
revocation. These checks cover queued receipts and digest conflicts too.

See [GB-T0.S1 §§3–5](../specifications/GB-T0-S1-system-contract.md#3-identity-and-authorization-invariant),
[GB-T5.S1 §3](../specifications/GB-T5-S1-persistence-recovery-contract.md#3-durable-acceptance-and-uncertain-outcomes)
and [ADR 0200 §4](../adr/0200-realtime-protocol-and-contracts.md#4-command-ordering-canonical-semantic-digest-and-idempotency).

## 3. Interpret the same receipt in two histories

Suppose the original edit committed at revision 42 with no intervening
write. The server can return its exact retained `ReceiptV1` to the reader
without writing, allocating a second revision or publishing another event.
HTTP would carry this receipt in a `200` response. The socket carries the
receipt alone. Compare it with two possible active lineages verified
independently of the receipt.

```json
{
  "readAtRelease": true,
  "reply": {
    "version": 1,
    "operationId": "a0000000-0000-4000-8000-000000000001",
    "boardId": "b0000000-0000-4000-8000-000000000001",
    "lineageId": "c0000000-0000-4000-8000-000000000001",
    "revision": "42", "policyGeneration": "7", "outcome": "accepted"
  },
  "current": {
    "activeLineageId": "c0000000-0000-4000-8000-000000000001",
    "saved": true, "keepRetry": false
  },
  "historical": {
    "activeLineageId": "c0000000-0000-4000-8000-000000000002",
    "saved": false, "keepRetry": false
  }
}
```

- **Current receipt.** Match the full verified operation key and the displayed
  active lineage. Clear that retry and report “Saved at revision 42”.
  Render content only from authorized, verified board data. Ignore duplicate
  or unrelated receipts.
- **Historical receipt.** A restore started a new lineage. Clear only the old
  retry. Its acceptance leaves the restored board's save status untouched.
  Never replay the edit into that board. Rejoin and verify the active snapshot
  and contiguous tail before displaying restored content and its save status.

If the current lineage cannot be verified, keep the retry unresolved.
[ADR 0400](../adr/0400-activity-interface.md) separates save feedback from
the accepted view. Rejoining alone cannot confirm this operation.

## 4. Handle a rejection without inventing a save

These are alternative command replies after the same timeout. `httpEquivalent`
shows the [corresponding HTTP status](../workstreams/T8.md#validation-and-authority).
On a bound socket the command rejection is a `RejectionV1` with no HTTP
status in the message.

```json
{
  "denied": {
    "readAtRelease": false,
    "httpEquivalent": 404,
    "reply": {
      "version": 1, "requestId": "20000000-0000-4000-8000-000000000001",
      "error": {"code": "NOT_FOUND", "retryable": false}
    },
    "saved": false, "keepRetry": true
  },
  "conflict": {
    "readAtRelease": true,
    "retainedPayload": {"label": "Draft"},
    "httpEquivalent": 409,
    "reply": {
      "version": 1, "requestId": "20000000-0000-4000-8000-000000000002",
      "error": {"code": "IDEMPOTENCY_CONFLICT", "retryable": false}
    },
    "saved": false, "keepRetry": true
  },
  "unavailable": {
    "httpEquivalent": 503,
    "reply": {
      "version": 1, "requestId": "20000000-0000-4000-8000-000000000003",
      "error": {"code": "DEPENDENCY_UNAVAILABLE", "retryable": true}
    },
    "saved": false, "keepRetry": true
  },
  "throttled": {
    "httpEquivalent": 429,
    "reply": {
      "version": 1, "requestId": "20000000-0000-4000-8000-000000000004",
      "error": {"code": "RATE_LIMITED", "retryable": true, "retryAfterMs": 1500}
    },
    "saved": false, "keepRetry": true
  }
}
```

| Branch | Decision |
| --- | --- |
| Denied | Read was revoked before release. Suppress the prepared result. An unreadable, missing or foreign board gives the same `NOT_FOUND`. If read fails before lookup, skip lookup entirely. Withdraw protected views and hide the frozen retry until the original scope is authorized again. |
| Digest conflict | In this counterexample the key was already used for “Draft”. Only the exercise shows the other payload. Reject the mismatch even on a retired lineage. Stop automatic retries and investigate the identity collision. Never change the frozen edit to match. |
| Unavailable | If authority, the serving inventory or commit evidence cannot be verified, leave the outcome unknown. Reconcile under fresh authority with bounded backoff. |
| Throttled | Wait before retrying the frozen command. Only `RATE_LIMITED` can have an optional positive `error.retryAfterMs` in milliseconds under an approved profile. The example delay is synthetic. |

Only `RATE_LIMITED` and `DEPENDENCY_UNAVAILABLE` have `retryable: true`.
That flag cannot settle the earlier timeout. Even `401 UNAUTHENTICATED`
or `403 FORBIDDEN` can replace a protected reply. A denial reveals no receipt,
digest result, lineage or revision. A refused attempt creates no state change,
revision, receipt, accepted event, outbox entry or acceptance audit. A prior
commit stands.

On a verified miss for a retired lineage, incomplete receipt coverage after
disaster recovery gives `503 DEPENDENCY_UNAVAILABLE`. Only proven complete
coverage permits `409 LINEAGE_CHANGED`. Reconcile the current board and offer
deliberate discard or a separately authorized new intent with a new operation
ID and current preconditions. A genuine miss on the active lineage still
requires current write permission and valid preconditions. The reader in
this exercise cannot make that write.

Sources include [GB-T0.S1 §§4–6](../specifications/GB-T0-S1-system-contract.md#4-versioned-command-receipt-and-error-shapes),
[GB-T5.S1 §5](../specifications/GB-T5-S1-persistence-recovery-contract.md#5-distinct-recovery-boundaries),
the [documented error table](../../research-fixtures/t8-route-envelope/rejection-envelope-consistency.test.mjs)
and [`ERROR_HTTP_STATUS_V1` and `isRetryableErrorCode`](../../packages/contracts/src/index.ts).

## Keep Discord and Guildboard responses separate

Discord REST **v10** identifies the upstream API in the
[developer guide's version reference](../discord-developer-guide.md#planned-openapi-and-websocket-contract)
(Discord API versioning, checked 2026-11-17). Guildboard independently uses
HTTP `/v1`, message `version: 1` and socket subprotocol `guildboard.v1`.

If Discord returns **429** during a membership refresh, the server honors
`Retry-After` or `retry_after` for the applicable bucket. See
[Discord Rate Limits, D13](../research/t1-current-source-assessment-2026-11-16.json)
(checked 2026-11-16). The client cannot interpret that upstream response as
a Guildboard rejection or receipt. If fresh membership remains unavailable,
Guildboard fails closed with `DEPENDENCY_UNAVAILABLE` where a reply is possible.
The application **429** above concerns Guildboard's own admission limit.

**Evidence boundary.** The [offline test](../../tests/verification/test_developer_api_retry_guide.py)
checks these synthetic examples. The `board-command-retry` claim is planned.
Runtime behavior remains unresolved under GB-T13.01.02.V1 (#428). Identity
and transport owners still need client and security review and real Discord,
proxy, service and storage evidence. The socket stays disabled pending T8
and security agreement on its bootstrap and fixtures.
