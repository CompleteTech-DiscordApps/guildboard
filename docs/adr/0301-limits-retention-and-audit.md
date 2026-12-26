# ADR 0301: Limits, data retention and audit

Status: proposed, 2026-12-26. Stable issue IDs: GB-T9.02 (#301) for limits and GB-T9.03 (#308) for retention and audit. It has had no independent review and is not merged. This ADR builds on the [GB-T9.S1 security and privacy contract](../specifications/GB-T9-S1-security-privacy-contract.md) (the "S1 contract"). It records proposed decisions, consumer handoffs and offline checks.

Version: 1.

> [!IMPORTANT]
> The retention periods below are a **proposed privacy policy**. The owner must accept them, after a legal review, before any release that collects the affected data. Until then the S1 contract's rule stands: keep the affected collection and features from release. All limits below are provisional until a load test measures them.

## Question and constraints

The S1 contract leaves five rows in its "Owner decision needed" table. This ADR settles the part of rows 3, 4 and 5 that the lead proposed and states what stays open. Rows 1 and 2 are out of scope and are not decided here.

Constraints taken as given:

- [GB-T0.S1](../specifications/GB-T0-S1-system-contract.md) §4 candidate ceilings: 64 KiB per encoded command, 100 element changes per compound (never split), 256 KiB inbound queued command bytes per socket, 1 MiB outbound durable queue per socket. Its §7 load profile is 5,000 elements per board and 5 operations per second per writer; that is a test target, not a limit.
- T0 error names are fixed: `PAYLOAD_TOO_LARGE`, `RATE_LIMITED` (with `retryAfterMs` only for throttling), `DEPENDENCY_UNAVAILABLE`. This ADR adds no code.
- S1: no implicit receipt expiry; no indefinite backup exception; an unavailable required audit path fails the mutation closed; an unanchored audit suffix does not count as accepted history; deletion markers must be readable independently of a restored generation.
- Hosting stays the mandatory GoDaddy Linux VPS. Where the stores sit is not decided here.
- Asset limits belong to ADR 0300, which is being written in parallel and is not on this branch. This ADR only refers to it.

## Evidence

Accessed 2026-12-26 unless noted.

Repository evidence revision: `faf1bde48b25774995cecfb39befb21496be6ea3`. All local evidence cited in this ADR is pinned to this revision.

| Claim | Source | Limit of the evidence |
| --- | --- | --- |
| A WebSocket message can be split over several frames, so a per-frame limit alone does not bound a message. Close code 1009 means "message too big". | [RFC 6455](https://www.rfc-editor.org/rfc/rfc6455.txt) §5.4 and §7.4.1 (fetched and read) | Says nothing about the server library in use. Whether its limit counts frames or reassembled messages is **unproven**. |
| MySQL has separate `INSERT`, `UPDATE`, `DELETE` and `DROP` privileges; `SELECT ... FOR UPDATE` needs `SELECT` plus at least one of `DELETE`, `LOCK TABLES` or `UPDATE`. So an insert-only account cannot lock audit rows with `FOR UPDATE`. | MySQL 8.4 manual, [Privileges Provided by MySQL](https://dev.mysql.com/doc/refman/8.4/en/privileges-provided.html) and [InnoDB Locking Reads](https://dev.mysql.com/doc/refman/8.4/en/innodb-locking-reads.html) (fetched and read) | Not tested on a server; none is available here. MariaDB 11.8 (the [ADR 0004](0004-editor-and-database-selection.md) fallback) was **not checked**. |
| The existing synthetic audit model already chains records per scope with SHA-256 over a version tag, sequence, previous hash and event, starting from an all-zero root, and verifies against an independent anchor holding a checkpoint and an accepted head. It reads at most 4,096 records. | [audit-evidence.ts](../../apps/api/src/audit-evidence.ts) (read, not changed) | Local synthetic ports only; no durable store. |
| The existing resource model meters principal, guild, board, socket and global scopes and returns `PAYLOAD_TOO_LARGE` or `RATE_LIMITED`. | [resource-admission.ts](../../apps/api/src/resource-admission.ts) (read) | Holds no approved profile values. |
| The closed `DeletionJobV1` guild target contains only `guildRef`. The decision helper checks that scope, and the initial SQL schema keys jobs by guild and job ID. | [deletion-job.ts](../../apps/api/src/deletion-job.ts) and [0001_initial_innodb.sql](../../database/migrations/0001_initial_innodb.sql) | An uninstall purge needs a separately verified lifecycle binding before activation. |

Not proven and not claimed: how Discord's proxy treats WebSocket frame sizes, whether the server is told when an app is uninstalled, how Excalidraw counts deleted elements, and any throughput, memory or reconnect figure at 10,000 elements. No load test or database test was run for this ADR. The database and Discord tests run on GitHub or in real environments, not here.

## Alternatives and decision

### Limits (provisional until a load test)

| Limit | Decision |
| --- | --- |
| WebSocket frame | **256 KiB**, enforced on each frame and on the reassembled message, for client-to-server data. Larger: close with 1009. This is an outer net before parsing. The T0 ceiling still applies after it: an encoded command over 64 KiB gets `PAYLOAD_TOO_LARGE` and the socket stays open. Outbound snapshot chunking is not decided here (T8). |
| Operation rate | **30 operations per second per user per guild, burst 60**, as a token bucket: refill 30 per second, capacity 60. One command message is one operation, whatever its number of changes. Presence has its own budget (T0). The bucket is keyed by the server-verified guild and user and shared by all of that user's sockets. |
| Board size | **10,000 elements per board.** The check runs inside the same atomic commit as the change, so two concurrent adds at 9,999 let exactly one win. Activation is blocked until T3/T5 decide the authoritative server-side count of live elements and the separate bound for retained tombstones, including deletion, undo, import and restore at the boundary. A refused add has no effect: no revision, receipt, event or audit record. Deletions are always allowed at the cap; the tombstone decision must preserve that property. An import or restore counts like any other change. Refusal uses `RATE_LIMITED` without `retryAfterMs`, as the [GB-T5.S1 persistence and recovery contract](../specifications/GB-T5-S1-persistence-recovery-contract.md) does for an explicit capacity limit. |
| Assets | Not decided here. See ADR 0300. |

A separately bounded ingress path enforces frame, message, encoded size and parser-work limits before authorized receipt lookup. After current read authorization and receipt lookup, identical retained-receipt retries follow T0/T5 receipt and lineage ordering without consuming the new-write quota. For a new write, apply the shared bucket only after receipt and lineage checks. Over the new-write rate limit: the command returns `RATE_LIMITED` with `retryAfterMs`, creates no receipt and no accepted effect, and is not written to the audit chain. Sustained over-limit traffic closes the socket (the threshold belongs to the profile). If shared limit counters are unavailable, new writes fail closed with `DEPENDENCY_UNAVAILABLE`; a per-process fallback is not used.

Why these stand: the 256 KiB frame is four times the command ceiling, so no valid command is refused by it, and it equals the per-socket queue ceiling, so one frame cannot exceed the queue. 30 per second is six times the T0 test rate of 5 per second per writer; burst 60 allows two seconds of full rate. 10,000 is double the T0 test profile; the load test must cover it, not 5,000.

No lead proposal was changed. Note for the load test: 30 maximum-size commands per second is 1.875 MiB per second per user per guild. Two guild buckets permit 60 commands per second and 3.75 MiB per second for one user before other limits; aggregate traffic grows with the number of guilds. A separate byte budget per user may be needed. That is open.

| Alternative | Assessment |
| --- | --- |
| Frame limit 64 KiB, equal to the command ceiling | Tighter, but leaves no room for an envelope. Revisit after measuring real message sizes. |
| Frame limit 1 MiB or the library default | Rejected: allows more buffering before any check than the per-socket queue. |
| Rate limit per socket | Rejected: a user opens more sockets. |
| Rate limit per IP address | Rejected: the address behind the Discord proxy and Nginx may not identify a user. Unproven either way. |
| Fixed window counter | Rejected: allows a double burst at the window edge; it cannot express the burst of 60. |
| Fall back to per-process counters when shared counters fail | Rejected: with several workers the real limit multiplies. |

### Retention (proposed privacy policy)

| Data | Rule |
| --- | --- |
| Deleted board | Hidden from everyone and fenced from reads and writes at once. Recoverable for **30 days** from the deletion time, then purged by a board `DeletionJobV1`. Restore needs current authority at restore time; which role holds it is T2's decision. |
| App uninstall | Same **30 days** for the whole installation lifecycle, then a guild `DeletionJobV1` with the lifecycle binding specified below. Assign a durable, server-verified lifecycle identity and bind data, recoverable backups, checkpoints and deletion markers to it; the Discord guild ID alone does not identify an installation. A reinstall inside the window may restore access only after current authority is verified by T1 and T2. Until then the data stays fenced. How the server learns of an uninstall is **unproven**. |
| Backups | Each backup expires **35 days** after its creation. A restore refuses a backup older than 35 days even if pruning has not removed it. |
| Operational logs | **30 days**, including copies in log sinks and archives. |
| Audit records | **1 year** from each event's time in ordinary history and exports. Routine live removal follows in whole segments with a 24-hour maximum segment span and a 24-hour purge lag after the segment's last expiry (see Audit). Backups have their own 35-day window from creation and can contain records past the event cutoff. Delayed physical pruning or approved holds can extend physical retention. |
| Deletion markers | Write the local marker **in the same transaction as the delete or authorized fence lift**. Independent publication is required for acceptance, as specified below. Keep each marker or equivalent independently verifiable coverage until every eligible backup, restorable document checkpoint and in-flight restore has a verified applied deletion cut covering it or can no longer use an older cut. Inventory staged backups by their actual cut, including those finalized after `live_complete`. A restore remains covered through its exposure fence even if its source expires while it is isolated. Fail closed if coverage or inventory cannot be verified. |
| Receipts | No expiry of their own. They follow the board: kept while the board exists, purged with it. |
| Identifiers | Board IDs are never reused. A Discord guild ID persists across installs: bind each guild deletion fence and restore marker to its recoverable installation lifecycle so an old marker cannot hide or expose a fresh installation. |

The ordinary target after deletion is live purge at 30 days and backup physical removal by 65 days when purge and backup jobs run on time. Backup age determines restore eligibility; physical removal can occur later. Interrupted purge can produce later backups containing the data, and failed pruning or approved holds can extend physical retention. The privacy disclosure (#322) must explain these delays and approved exceptions, distinguish restore cutoff from physical removal, and say that copies already delivered to users are out of reach.

#### Uninstall purge binding

When scheduling an uninstall purge, bind the job ID durably and immutably to the verified guild and old installation. Persist that binding atomically with the job before applying any purge fence. Use a server-owned companion record keyed by the guild and job ID to carry the lifecycle alongside the closed `DeletionJobV1` shape. Keep and verify the binding across process restarts and recovery for as long as work can be retried.

At every phase and retry, including resuming or running queued work, require current purge authority for that exact job, guild and installation. Check the stored binding and authority with the phase update and at the point of each effect. Scope fences, stale delivery suppression, copy inventory, purge batches and completion evidence to the bound installation. Pause with no fence, purge or phase change if the binding or authority is missing, stale or mismatched. A job with an unverified legacy binding remains paused pending reconciliation with authoritative lifecycle evidence. A fresh installation in the same guild uses a distinct lifecycle, even while the old job is pending. T5 and T9 must prove the durable binding before enabling uninstall purge, including storage, recovery and authority checks at the adapter boundary.

#### Time bounds

A wall clock can jump ahead while remaining available. An early trigger timestamp can also make data appear older. Require a fresh, verified clock-error bound from an independent time source for both the recorded trigger and the time of each age-based action. Preserve the trigger bound with the timestamp across backup, recovery and retry. To expire data, use the minimum elapsed age (earliest possible current time minus the latest possible trigger time) and require it to reach the full retention period. Recheck the bound and age at each irreversible step, including after a pause or retry.

For restore eligibility, use the maximum possible elapsed age (latest possible current time minus the earliest possible trigger time) to prove that the source and any recovery window it uses are still within their limits. Keep an unproven restore isolated. Do not use uncertain backup age to remove it from marker coverage. T5/T9/T11 must specify the independent source, error and freshness limits, and recovery after a failed check. Retention activation waits for approval and verification of this time policy.

#### Deletion marker publication

Each accepted delete or authorized restore has its own durable transition ID, allocated before the first write and reused for retries. A purge job ID is optional and is not the transition identity. The independent store keeps authenticated, append-only records ordered per scope and lifecycle. Each record binds opaque scope and lifecycle references, the transition ID, order, time and action (`set-fence` for delete or `lift-fence` for authorized restore). The latest committed marker determines the fence.

Before the source transaction can commit, durably record an authenticated pending transition in the independent store. Serialize pending records, commit outcomes, restore exposure and marker retirement for overlapping scopes and lifecycles. A later transition must wait for any earlier unresolved transition in that order. After the source commits, durably publish the committed marker under the same identity before acknowledging either transition or exposing a restore. A committed delete stays locally fenced during publication. A pending or unpublished lift never exposes content. Withhold success, including on retry, while publication is unavailable or uncertain. If the pending record cannot be verified, the source transaction must not commit. Report the dependency failure or uncertain completion through the existing T0/T5 outcome rules.

When the source is lost before publication, a pending transition keeps recovery isolated even if the earlier marker stream is complete through its last committed marker. Resolve it only with affirmative proof of commit or proof that the transaction cannot commit, recording the committed marker or aborted outcome durably under that identity. Missing source data cannot prove abort. At the exposure fence, verify and apply the current independent cut and require that it contains no unresolved transition for the scope or its enclosing lifecycle. Replay from the independent store must work without the source database. T5/T9/T11 must prove ordering, retry and recovery before activation.

| Alternative | Assessment |
| --- | --- |
| Purge at once, no grace | Best for minimising data, but a mistaken delete is final. Rejected as the default. |
| 7 or 90 days of grace | Not selected. 90 days keeps deleted content longer than needed; 7 days is short for an unattended server. The owner may change this value. |
| Keep markers forever | Rejected: a permanent list of deleted scopes is itself retained data. |
| Marker only at purge | Rejected: leaves the grace window open to resurrection by restore. |
| Record the transition outside the source only after commit | Source loss between commit and publication can leave recovery with a complete-looking but outdated marker history. |
| Expire markers by a fixed age | Rejected: a late or failed backup pruning would then allow resurrection. The rule is tied to verified applied cuts and the inventory of all recoverable consumers. |

### Audit

- **One hash chain per scope**, using the three S1 scope kinds: one per board, one per guild, one for the system. Each record hashes a version tag, its sequence number, the previous hash and the canonical event, with SHA-256 from an all-zero root, as in the existing model. Appends in a scope are ordered by a unique key on (chain, sequence), not by locking audit rows (the account below cannot). Of two concurrent appends one can hit the duplicate key. InnoDB rolls back the failed statement only; the transaction handler must roll back the entire transaction, including any staged authoritative change, receipt and outbox entry, before following T5 bounded retry rules with the same operation identity. Actual ordering, rollback and retry behavior remain **unproven** until a MySQL test on GitHub runs them.
- **Insert-only database account.** The application runtime writer gets append authority and only the minimum scoped sequence or head data needed for ordering, with no table-wide audit-history `SELECT`, `UPDATE`, `DELETE` or `DROP`. A separate scoped, accountable verifier serves history reads and export. T5 must prove the actual grants and ordering mechanism on the database before activation. A third account, used only by the scheduled expiry job and unavailable to the application, may remove expired segments; each use is itself audited in the system chain. Whether expiry deletes rows or drops partitions is T5's choice.
- **Chain head stored outside the database daily.** Write one manifest per day, including days when no chain advanced. It lists the chain ID, sequence and head hash of every chain that advanced and carries the previous day's manifest hash. The store is outside the database and the application credentials cannot delete from it. Keep each manifest needed to anchor records in live data, backups or approved custody, plus the unbroken sequence of predecessor links through the trusted current manifest. This includes intervening manifests with no advancing heads.
- **Manifest expiry preserves that proof.** Pruning may retire only a prefix no longer needed by retained anchors. Before deleting it, verify the existing sequence and durably publish an independently authenticated manifest-chain checkpoint binding the last retired day and its manifest hash. Verify the first surviving manifest against that checkpoint and every subsequent daily link against its predecessor. The checkpoint must be independently readable during verification and recovery. T9/T11 own the store, authentication and retirement proof, which must be verified before manifest pruning is enabled.
- **The daily manifest is not enough alone.** S1 says accepted active-tail truncation must fail and an unanchored suffix is not accepted history. With a daily anchor, up to a day of tail could be cut unseen. So the independently held live accepted head per scope, which the existing model already expects, is required in addition. Its store and its atomic update with the commit are open. Until it is proven, verification reports the tail since the last manifest as unanchored.
- **Publication expires per event.** Exclude an event when its minimum verified age reaches one year. Apply the cutoff to ordinary history and exports during normal operation and after recovery, including service-controlled copies and derived results. Check current expiry and custody at release, including for results prepared earlier. Material restricted to approved custody is excluded from both projections even when its event is within the year or its record is still needed for integrity verification. If current time or custody evidence is unavailable, withhold the affected results until it can be verified.
- **Physical expiry keeps the chain verifiable.** Group contiguous records into segments with a maximum span of 24 hours between their latest possible event times and a maximum span of 24 hours between their verified expiry deadlines. Seal segments before either bound would be exceeded and let idle segments close without waiting for a new append. Remove live segments whole within 24 hours of the youngest event reaching its verified cutoff (the last cutoff in the segment). With healthy jobs and verified time this leaves routine live copies for at most 48 hours after an individual event's verified cutoff. Alert on a missed deadline. Before removing a segment, establish durable, independently trusted audit-record checkpoints at expiry boundaries and verify that any held evidence and its verification proof are preserved in scoped, restricted custody. Account for backups separately. Bounded verification must cover every retained segment from independently trusted checkpoints through the live accepted head. This and continued audited appends beyond the current 4,096-record model ceiling are prerequisites for activating retention and segment expiry.
- **Recovery reapplies current audit retention.** Before a recovered generation serves audit history or exports, independently verify and apply the current expiry and approved hold decisions for every recovered event, using the approved time bounds. Reconcile against authoritative evidence outside the recovered generation, including expiry and hold changes since the backup and any approved restricted custody. Obtain the current inventory of all retained audit segments from that independent evidence. Verify every inventoried segment, including those at or before the selected checkpoint, using independently trusted checkpoints and the live accepted head. Independently derive the expected history and export from the full inventory using current expiry and custody decisions. Keep expired records out of history and exports, including recovered copies and derived results. Preserve material covered by a current hold only within its approved scope and custody. Keep recovery isolated if inventory coverage or either projection cannot be verified at the exposure fence.
- **Not in the chain:** denials of ordinary traffic, rate-limit refusals and malformed input. These go to bounded 30-day telemetry, so a flood cannot grow audit data. Which `denied` and `failed` outcomes enter the chain is set per action by the registry (open).

| Alternative | Assessment |
| --- | --- |
| Plain table and application discipline | Rejected: a compromised or buggy application could rewrite history. |
| Hash chain, insert-only account, daily outside head (selected) | Detects rewriting and removal, needs no new product. Does not prove an event is true, and an administrator of the database can recompute the whole chain unless the outside copies exist. |
| Row locks to order appends | Rejected: needs `UPDATE` or `DELETE`, which breaks insert-only. |
| Logs sent only to an outside service | Rejected: not atomic with the change, which S1 requires. |
| Signed records with a key outside the application | Valuable but needs key management. Deferred; may be added later. |
| Merkle tree or transparency log | Rejected for now: more machinery than the threat needs. |
| Database-native immutable tables | Not established for MySQL 8.4 or MariaDB 11.8 here. Not relied on. |

## Contracts and security implications

Failure behaviour:

| Failure | Result |
| --- | --- |
| Frame or message over 256 KiB | Close 1009; nothing parsed, nothing stored. |
| Command over 64 KiB, over rate, board at 10,000 elements | `PAYLOAD_TOO_LARGE` or `RATE_LIMITED`; no receipt, revision, event, outbox or audit record. |
| Limit counters unavailable | New writes `DEPENDENCY_UNAVAILABLE`; reads and presence are not affected by this rule. |
| Trusted time missing, stale or outside the approved bound | Pause age-based purge, backup pruning, log expiry, marker removal and audit segment expiry. Withhold audit history and exports with unverified expiry decisions. Keep restores with unproven age eligibility isolated. Alert and revalidate before resuming. |
| Purge fails or is interrupted | The job keeps its last durable phase, stays hidden, and retries idempotently (S1). Alert thresholds are T11's. |
| Uninstall purge binding or authority cannot be verified | Pause at the last durable phase with no fence or purge effects. Require current authority for the bound installation to resume. |
| Backup pruning fails | Backups outlive 35 days; alert; restore refuses them by age. |
| Independent marker publication missing or uncertain | Block commit without a verified pending record. Withhold success until the committed marker is durable. An unresolved pending record keeps recovery isolated. |
| Marker store, checkpoint inventory, backup inventory or applied cuts unreadable | A restore stays isolated (S1). Marker removal does not run. |
| Audit store unavailable or record invalid | The mutation fails closed with no effect. |
| Duplicate-key conflict on audit append | Handler rolls back the entire transaction before bounded retry with the same operation identity; no partial effect. |
| Daily manifest missed or predecessor link unverifiable | Verification and release evidence stay blocked and an alert fires. Any additional cutoff threshold is open, subject to the required live-head path below. |
| Live accepted head missing, stale or unavailable, or atomic advancement unverifiable | Reject audit-required transitions before acceptance with no effect; alert and keep verification blocked. |
| Chain break found | Integrity alert; the scope is untrusted; no automatic repair or rewrite; evidence preserved privately under SECURITY.md. |
| Current audit inventory, expiry, hold decisions or reconciliation cannot be verified | Keep the recovered generation isolated. Recheck and reconcile at the exposure fence, ordered against inventory, expiry and hold changes, before serving audit history or exports. |

Security effects:

- Buckets, counters and chains are keyed by server-verified guild, board and user, never by client claims. One tenant's flood cannot spend another's budget, and audit access follows the S1 rule that board access gives none.
- The audit insert-only rule defends against a compromised application, a moderator or SQL injection. It does not defend against someone who controls the database server and every outside store; the outside manifests and the live head are what narrow that.
- Markers and manifests hold opaque references only, no content and no raw personal data. They are still retained data and appear in the disclosure.
- A user deletion request that touches audit records conflicts with the 1-year audit period. Whether `actorRef` can be unlinked from a person is open (below).
- Retention by trusted server time only; the client never supplies a time.

### Status of each "Owner decision needed" row

| Row | Status | Who decides what is left |
| --- | --- | --- |
| 1. T1/T2 with Security Engineering: Discord evidence, scopes, session and invalidation bounds | **Left open.** Not in this ADR's scope (Discord sign-in, sessions, scopes). | T1/T2 with Security Engineering |
| 2. T2/T4/T5/T8: lock and serialization, cross-worker commit proof, codec, error precedence | **Left open.** Lock and ordering proof belong to ADR 0300 and the sync work. This ADR only requires that its own checks (element cap, audit append) run inside the same atomic commit. | T2/T4/T5/T8 |
| 3. Finite ingress, parser, resource, queue and storage profile | **Partly decided:** frame, operation rate, burst and element cap above; T0 command, compound and queue ceilings carried; assets by ADR 0300. **Open:** the authoritative live-element count and tombstone bound; parser depth, field and decoded-byte limits; connections per user, board, guild and globally; per-user byte budget; presence rate; storage quotas; pre-sign-in frame size; slow-consumer timeouts; the load test itself. Until approved: disable unbounded actions. | T3/T4/T5/T8/T10 with Security Engineering; load test by T11/T12 |
| 4. Privacy: purpose, basis, access, retention, deletion and backup window, recovery, holds, disclosure | **Partly decided (proposed):** retention triggers and periods in the retention table, marker rule, backup and log periods, per-event audit expiry, limits on segment span and routine live purge lag, and audit retention reconciliation before restore exposure. **Open:** time source and tolerance policy; independent marker publication and reconciliation protocol; purpose and lawful or product basis per class; access per class; identity and membership evidence period; subject (person) deletion requests and `actorRef` unlinking; hold rules; disaster-recovery RPO and RTO; disclosure text (#322); legal review. Until approved: keep affected collection and features from release. | Privacy decision owner designated by the maintainer, with T5/T9/T11 and legal review; the owner accepts |
| 5. T9/T11 with Security Engineering: audit registries, sizes, checkpoint and verification protocol, access matrix, incident roles, expiry | **Partly decided:** chain per scope, insert-only account, daily outside manifest with verifiable predecessor coverage, live accepted head required, 1-year expiry per event with bounded whole-segment live removal. **Open:** action and outcome registry; field and entry sizes; manifest store and authentication; live-head store and its atomic proof; verification protocol and cadence; access matrix; incident roles; additional cutoff for missed daily manifests. Missing or unverifiable live heads already fail audit-required transitions closed. Until approved: fail transitions that need audit if the path is unavailable. | T9/T11 with Security Engineering; maintainer names incident roles |

## Consumer handoffs and acceptance

No reviewer or consumer has reviewed this ADR. No approval is claimed.

| Consumer | What they take |
| --- | --- |
| T8 transport | Bounded ingress, authorized receipt and lineage ordering before the new-write rate bucket, error mapping, no side effects on refusal. |
| T5 persistence | Decide live-element counting and a separate tombstone bound before activating the cap; enforce it inside the commit. Separate retained audit scope references from purgeable board and guild content and identity rows; any minimally retained identifiers need privacy-policy coverage. Implement scoped writer ordering and audit append, independent pending and committed marker publication, verified marker cuts for backups, checkpoints and in-flight restores, lifecycle identity, durable uninstall-job binding, retention jobs and bounded backup age checks. Enforce audit segment span and purge deadlines. Apply and verify current per-event audit expiry and holds at normal release and verify full inventory coverage and both projections at restore exposure. |
| T9 (#310, #313) | Soft-delete state before the `DeletionJobV1` (its `fenced` phase has no 30-day hold, so a record such as a purge-after time is needed); lifecycle-scoped uninstall purge authority at every phase and retry; audit chain, accounts and expiry. With T5 and T11, define the independent inventory and evidence for restore reconciliation and the proof of approved hold custody. |
| T11 | Daily manifest and verifiable prefix retirement, alerts, independent time checks, backup pruning, log expiry, load test. Prove routine audit purge bounds and isolation and ordering of audit retention reconciliation at restore exposure with T5 and T9. |
| T12 | Test allow and deny at each boundary and zero effects on refusal; deletion, undo, import and restore at the decided element and tombstone boundaries, and concurrent adds at 9,999. Test a lost-ACK identical retry with shared write counters unavailable; concurrent audit appends on MySQL with the losing transaction leaving no board change, receipt, outbox entry or audit record before bounded same-identity retry, and runtime grants denying history reads; appends beyond 4,096 and verification of all retained segments after expiry through the live head; rejection before acceptance for an unverifiable live head. Purge board and guild while preserving verifiable in-policy audit evidence. Test interrupted purge, staged older-cut backups, restorable checkpoints and restores that remain isolated past backup expiry, with verified marker coverage through exposure. Replay delete, authorized restore and re-delete from an older backup with the source database unavailable, verifying the latest fence and authenticated transition identity. Test a fresh install in the same guild after expiry while the old lifecycle marker is still needed. Test tampered and truncated chains and restore refused by age. |
| T12 marker publication | For delete and fence lift, test loss of the source after local commit and before independent marker publication. Require no success acknowledgment, keep the older backup isolated, and verify that retries preserve the transition ID and recovery remains fenced until independently reconciled. Also test store failure before local commit and after durable publication but before acknowledgment, and race exposure with a new pending deletion. |
| T12 uninstall purge | Interrupt a purge after the grace period and start a fresh installation in the same guild with the old purge still pending. Create new data, restart the purge worker and resume from the last durable phase. Verify only the old installation remains fenced and is purged, and the fresh installation remains readable and writable with its data and copies intact. Exercise missing or mismatched binding or authority at phase changes and during a batch retry, including authority for the fresh installation. Verify zero fence, purge or phase effects on refusal. |
| T12 time bounds | Test a 31-day forward clock jump on an available clock, a slow trigger clock, and missing or stale independent time evidence during work and on retry. Verify no early expiry, marker retirement or unproven restore, and safe resumption when bounds are re-established. |
| T12 audit restore | Restore an eligible backup containing a segment that expired and was purged after the backup. Verify the purged segment stays inaccessible through history and exports while the retained history verifies from the expiry checkpoint through the live accepted head. Select a newer checkpoint and verify missing older retained records keep recovery isolated even when the tail verifies. Verify that omitting those records from either projection also blocks exposure when current decisions allow their publication. Exercise a hold placed or released after the backup. Verify that custody-only evidence can contribute to the integrity proof while exposure serves the allowed records, and that including that evidence in either history or export prevents exposure. Verify that missing or stale decisions, failed reconciliation, and an expiry or hold change racing exposure keep recovery isolated until the result is verified again. |
| T12 manifest retention | Exercise two days with appends separated by a quiet day. Verify the complete sequence, reject pruning the quiet manifest while the earlier anchor is needed, detect a missing quiet manifest, and verify through a permitted prefix retirement using the independently authenticated manifest-chain checkpoint. |
| T12 audit expiry | Exercise two differently aged events in the same segment. In normal service and after recovery, exclude the older event at its cutoff while the younger event remains available in both history and export. Exclude the younger event at its own cutoff. Verify the segment span, the whole-segment purge deadline even when there are no new appends, and integrity after purge. |
| #322 | Disclose the ordinary 65-day target, per-event audit cutoff, 24-hour segment span and 24-hour routine live purge lag, restore cutoff versus physical removal, delays from failed purge or pruning, approved holds and exceptions, retained identifiers, and what delivered copies mean. |

Acceptance needs: fresh independent review; owner acceptance of the retention policy after legal review; a load test; a MySQL test of the append ordering and privileges (GitHub); real Discord checks of frame and uninstall behaviour.

## Consequences and follow-up

- The model in `audit-evidence.ts` replays from the start and refuses appends at 4,096 records as well as limiting verification. T5/T9 must replace that ceiling with bounded verification of all retained segments and support continued appends before this retention design is activated. Starting at the latest manifest alone would skip older retained history.
- Real-world limits may differ after the load test; every number here may then change by a new or amended ADR.
- Longer audit retention keeps some personal references for a year; the legal review must accept or change it.
- Unproven and open items are listed above. None is hidden in a default.
