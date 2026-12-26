# ADR 0300: Database storage and recovery

Status: proposed. Stable issue IDs: GB-T5.02 ([#144](https://github.com/CompleteTech-DiscordApps/guildboard/issues/144)), GB-T5.03 ([#180](https://github.com/CompleteTech-DiscordApps/guildboard/issues/180)) and GB-T5.04 ([#187](https://github.com/CompleteTech-DiscordApps/guildboard/issues/187)). No issue is closed or accepted by this ADR.

This ADR builds on [ADR 0004](0004-editor-and-database-selection.md) and the proposed [GB-T5.S1 persistence and recovery contract](../specifications/GB-T5-S1-persistence-recovery-contract.md). It does not repeat or change either. Where it says "the contract", it means GB-T5.S1; section numbers refer to that file. The T0 and T9 contracts govern the wire shapes, release fence, deletion and audit semantics that the contract already consumes.

## Question and constraints

How do the API and the collaboration code store, acknowledge, snapshot, compact, restore and attach images to boards, given that the contract already fixes the logical schema, migration phases, the atomic commit rule and the recovery boundaries?

Constraints that this ADR keeps:

- Server authority and tenant scope (ADR 0002, contract §1): every query, lock, cache key and object lookup uses a verified guild and board.
- ADR 0004: MySQL/InnoDB first, MariaDB separately verified, no assumption that the two are interchangeable.
- Contract §3: one durable transaction, acknowledgment only after a durable commit witness, no "saved" on doubt.
- Contract §4: a snapshot is a consistent cut; asset bytes are immutable; every size bound is finite or the path is blocked.
- Mandatory deployment on one GoDaddy Linux VPS with a private database and persistent private assets. This ADR makes no hosting decision.

Out of scope (decided elsewhere or not decided here): retention of deleted data and of backups, limits of the HTTP API and WebSocket, hosting, and anything that depends on Discord. The T0 limits (64 KiB encoded command, 100-element compound) stay as the contract states them.

## Evidence

Sources were accessed on 2026-12-26 unless noted. The evidence for the existing asset publisher is local. The proposed shared store and target deployment still need integration evidence.

| Claim used by this ADR | Source | Status |
| --- | --- | --- |
| MariaDB 11.4 is a long-term-support series, GA 29 May 2024, community end of life for maintenance 29 May 2029. | MariaDB Foundation, <https://mariadb.org/about/> (maintenance policy table). | Read from the official page. Dates can change; refresh before adoption. |
| MySQL 8.4 is an LTS series that follows the Oracle Lifetime Support Policy (5 years premier, 3 years extended). Features are added or removed only in 8.4.0. | MySQL 8.4 Reference Manual, "MySQL Releases: Innovation and LTS", <https://dev.mysql.com/doc/refman/8.4/en/mysql-releases.html>. | Read. The manual gives no calendar dates, so none are claimed. |
| `innodb_flush_log_at_trx_commit=1` is required for durable InnoDB commits. With binary logging, pair it with `sync_binlog=1`. MariaDB documents that `sync_binlog=0` with binary logging can lose committed InnoDB transactions even when the InnoDB flush setting is 1. Storage that misreports flushes can still lose data. | MySQL 8.4 manual, <https://dev.mysql.com/doc/refman/8.4/en/innodb-parameters.html>; MariaDB [InnoDB variables](https://mariadb.com/kb/en/innodb-system-variables/) and [binary log group commit](https://mariadb.com/docs/server/server-usage/storage-engines/innodb/binary-log-group-commit-and-innodb-flushing-performance#non-durable-binary-log-settings). | Documented engine behavior. Real disk behavior on the VPS is unproven. |
| An InnoDB lock wait timeout (error 1205) rolls back the current statement, not the whole transaction, unless the server runs with `innodb_rollback_on_timeout`. Same for MariaDB (default off). | Same two pages. | Read. Drives the "roll back explicitly" rule below. |
| `SELECT ... FOR UPDATE` locks the rows it reads and blocks other writers. | MySQL 8.4 manual, <https://dev.mysql.com/doc/refman/8.4/en/innodb-locking-reads.html>. | Read. Lock ordering under real contention is unproven; see the existing operation-transaction evidence. |
| mysql2 3.27.0 is MIT licensed, has six runtime dependencies (`aws-ssl-profiles`, `generate-function`, `iconv-lite`, `long`, `lru.min`, `sql-escaper`), and does not accept multiple statements per call unless `multipleStatements` is set (default false). Unsigned 64-bit values are returned as JS numbers unless `supportBigNumbers` is set, and as strings only with `bigNumberStrings` too. `execute()` uses the binary prepared-statement path. | The package itself: tarball <https://registry.npmjs.org/mysql2/-/mysql2-3.27.0.tgz>, files `package.json`, `lib/connection_config.js` (lines 151-153, 182, 211) and `lib/parsers/binary_parser.js` (lines 84-95). Registry metadata read 2026-12-26. | Read from installed code. No query was run against a server. 3.27.0 is the version evaluated, not an adoption lock. |
| SVG documents can carry script (`<script>` element). | MDN, <https://developer.mozilla.org/en-US/docs/Web/SVG/Reference/Element/script>. | Read. Browser behavior on a served SVG was not tested. |
| MySQL 8.4.11 and MariaDB 11.4.13 passed eight schema checks each and five operation-transaction cases each on the merged initial schema. | [GB-T5-02-01-V1](../evidence/GB-T5-02-01-V1-schema.md), [GB-T5-02-02-T1](../evidence/GB-T5-02-02-T1-operation-transaction.md). | Existing repository evidence, not re-run here. The T1 policy-contention cases are recorded as unexecuted. |

Not verified here: Oracle's own dated support table for MySQL 8.4, image-decoder behavior, GoDaddy filesystem behavior, and any Discord behavior.

## Alternatives and decision

Each decision names its main alternatives. "Open" marks what this ADR leaves to a named owner.

### D1. Engines, driver, migrations, package

**Decision.**

- MySQL 8.4 LTS series with InnoDB is the primary engine. MariaDB 11.4 series must pass the same engine suite in CI. A supported engine is an exact patch version with its own catalog manifest, as `database/README.md` already requires. Today those are MySQL 8.4.11 and MariaDB 11.4.13.
- ADR 0004 names MySQL 8.4.7 and MariaDB 11.8.3 as "historical evaluation pins". This ADR does not amend it. The 11.4 line is chosen because the repository's executed engine evidence is on 11.4.13 and MariaDB lists 11.4 as an LTS series with community maintenance to 29 May 2029. MariaDB 11.8 has no engine evidence here; it can be added later by a new manifest and the same suite.
- Driver: `mysql2`, with exact version pinned at adoption. Use `execute()` (prepared statements) for all statements that take values; never build SQL by string concatenation; no `multipleStatements`; `supportBigNumbers` and `bigNumberStrings` both on so that unsigned 64-bit counters stay lossless (contract §1). No ORM.
- Transport: Require an explicit DNS hostname for TCP and reject IPv4 and IPv6 address literals and numeric aliases before connecting. The evaluated mysql2 3.27.0 omits the TLS server name for IP addresses (`lib/base/connection.js` in the tarball above), so its identity check cannot be relied on for an IP endpoint. Pass that same configured hostname to the driver for connection and identity verification. Every TCP connection uses explicit `ssl` configuration with trusted CA certificates, `rejectUnauthorized: true` and `verifyIdentity: true`; the server certificate must match the configured hostname. The process refuses to start if a verified TLS connection cannot be established; plaintext fallback is forbidden. Only an explicitly selected local Unix socket bypasses TCP TLS, with local access restricted by filesystem permissions. The generic `DATABASE_URL` parser is unchanged; enforce the transport rule when the storage client consumes the configuration, for API and migration connections alike. URL query options cannot override the validated endpoint, selected transport or TLS requirements.
- Migrations: an own forward-only runner that implements contract §2 (ordered ID, expected source and target version, immutable digest, phases `planned` to `contracted`, durable owner fence, retry after checking recorded progress and real catalog effects). A forward migration must create a per-migration journal table to record each ordered migration ID and immutable digest, along with the progress and fencing required by contract §2. Preserve `schema_installation` as the installation record for 0001 and keep its identity and digest unchanged for the independent verifier. Bootstrap the new journal from that verified record and record the journal-creating migration itself; interruption and retry must reconcile the actual catalog and journal before proceeding. There are no down migrations: the rollback boundary is a verified forward repair or an isolated restore with a declared loss cut. A shipped migration file is never edited; its digest is part of the journal.
- The runner is a separate command run with the migration account. The API process never runs migrations at startup. Before serving or switching to another database, verify schema identity, generation and the compatible binary set, and read the effective global durability settings on the target engine: require `innodb_flush_log_at_trx_commit=1` in all cases and require `sync_binlog=1` whenever `log_bin` is enabled. An unsafe, missing or unverifiable setting keeps the service isolated. Keep those settings fixed while serving: changing them requires isolating the service and revalidating before reopening it.
- Accounts: separate application writer (DML on the tables it needs, no DDL), migration, backup/restore and audit-read accounts. Exact grants are written with the implementation.
- Package and files: a new package under `database/` (source, tests, SQL migrations next to the existing `database/migrations/`). The existing `database/verify_initial_schema.py` stays as the independent verifier of migration 0001 and is not replaced.

**Alternatives rejected.**

| Alternative | Why not |
| --- | --- |
| MariaDB first | ADR 0004 already chose MySQL first; nothing measured here reverses it. MariaDB stays a CI gate. |
| MySQL Innovation releases | Behavior may change between releases; the manual says LTS series do not change behavior. |
| MariaDB 11.8 as the pinned line | No engine evidence in the repository; the 11.4.13 evidence would not transfer. |
| ORM or query builder | Hides lock order, `FOR UPDATE` placement and exact error handling that the commit path depends on, and adds a dependency surface. The schema is small and scope keys are explicit. |
| `query()` with placeholders | Client-side interpolation; `execute()` keeps values out of the SQL text. |
| Existing migration tools | They assume reversible or loosely ordered migrations and do not model the contract's phases and fences. Adopting one would need an adapter as large as the runner. Revisit only with evidence. |
| Runner inside the API at startup | Gives the serving account DDL rights and risks concurrent migration by several processes. |

### D2. Interface between `database/` and the API

The package is a library used by the API (owner: Antigravity 1) and by jobs that run beside it. Wire, command, event and receipt types stay in `packages/contracts` (owner: Antigravity 2); this ADR defines none. The package exchanges opaque canonical bytes, digests and identifiers with its callers and returns plain outcomes that the API maps to T0 errors. The names below are operations, not signatures.

| Operation | What it does | Outcomes the caller must handle |
| --- | --- | --- |
| Verify storage | Check schema identity and phase, storage generation, compatible binary set and durability settings. | Ready, or isolated with a reason. |
| Commit operation | The only path that changes board content. See D3. | Accepted (with revision and receipt), replay of the original receipt, idempotency conflict, stale policy, lineage changed, base conflict, lifecycle refused, quota refused, unavailable, outcome unresolved. |
| Lookup receipt | After current scoped board-read authorization, consult only the verified current serving inventory for scoped receipts and coverage of missing identities; apply the read-release fence to every receipt-dependent result. | Found, absent with complete coverage, absent with unknown coverage. |
| Read head, state, tail | Scoped reads of the active head, the snapshot-plus-tail for join and reconnect, and ordered event ranges. | Data, or the T0/T9 concealment result. Authorization is the API's and runs first. |
| Outbox | Claim committed events, verify the current-authority witness at each release and mark delivered only after delivery. Record permanent suppression under the fences below. | At-least-once for eligible delivery. The caller deduplicates by lineage and revision. |
| Create snapshot, create checkpoint, list history | See D4. | Created, refused, unavailable. |
| Restore checkpoint | The contract §5 document restore as one lifecycle commit. | As Commit operation, plus source or projection rejected. |
| Compact events | See D4. | Compacted range, or refused with the missing condition. |
| Reserve, finalize, open, release asset; reconcile orphans | See D5. | Per step. A crash before SQL publication can leave private staging state for reclamation. |
| Record and read backup coverage | Pins cut-reachable bytes, records shared-store dependencies under D5 and reads the verified-backup evidence for compaction. | Pinned, or refused. |

Rules for every operation: the caller supplies a verified guild and board; the package never accepts a client path, a client role claim or an unscoped ID; it never returns data for another scope. A refusal creates no accepted state or reachable reference. Bounded denial telemetry and private staging records, pins and bytes follow their T9 and D4/D5 cleanup rules. Reconcile uncertain commits through D3.

How the board state is computed inside the commit is a design choice with two options:

| Option | Result |
| --- | --- |
| **Chosen:** the caller passes one pure, bounded, synchronous decision step that runs after the board row is locked and receives the locked head (state, revision, lineage, policy generation, lifecycle). It returns the next canonical state, event payload and receipt body, or a refusal. | One lock acquisition per command, no retry storm on a busy board. The database code never interprets elements. The step must not do I/O; the session recheck uses the exception below. |
| Optimistic: the caller reads, computes, and the commit only checks that the head has not moved. | Simpler layering but every concurrent writer on a hot board must recompute and retry, and a retry loop is a new load and fairness problem. |

Session and write authority: a bounded session callback and matching board generation alone cannot order session revocation against commit. The identity owners (T1/T2) and Antigravity 1 must provide an authoritative fence that serializes revocation and the action-specific affirmative write allow through commit. Denial, timeout or unavailable authority rolls back. New writes remain blocked until that fence is specified and implemented; the callback is not a substitute. Current scoped board-read authorization is required before every receipt or coverage lookup, including retries. Every receipt-dependent result, including conflicts and coverage-based absence, passes the T0/T9 current read-release fence; denial returns a receipt-independent result.

Storage write admission is a separate precondition for every serving mutation, including lifecycle commits, snapshot and asset publication, compaction, outbox updates and background jobs. D3 specifies the cutover fence; a valid session cannot grant storage admission.

**Release witness.** For each new ACK and each outbox release, acquire shared release admission for the currently authoritative storage generation from D3 before validating the witness. Bind the exact accepted transaction, receipt, event and outbox row to that generation and the scoped operation identity, semantic digest and committed revision. While admitted, apply the T0/T9 read-release fence for the recipient and hold both fences through the transport handoff. Queued data awaits those checks at handoff, and a worker that loses admission cannot complete a handoff. A stale, unavailable, unfenced, missing or mismatched witness withholds release and leaves the outcome unresolved.

For receipt-dependent results, including historical receipts, use the read checks above and hold release admission for the generation that supplied the verified receipt inventory through handoff. If that generation is no longer admitted, repeat the lookup on the current inventory or return safe unavailability.

**Permanent outbox suppression.** Under current storage write admission and the same board/lineage and T9 deletion fences used at release, transition `pending` to terminal `suppressed` only when durable lineage retirement or an applicable authoritative deletion marker proves the scoped event permanently ineligible for every permitted delivery. Final handoff must recheck the row's eligibility under those fences, including for an earlier claim. Recipient-specific denial, temporary failure or uncertain evidence leaves the row pending. Record a bounded internal reason and a reference to the authoritative evidence in the same transaction. Keep the original accepted event and receipt until their respective D4 rules allow retirement.

### D3. Commit and failure behavior

Decision: one transaction, in this order. The ordering applies the contract §3 steps to the existing tables.

1. Outside the transaction, with no database effect: the API authenticates, derives scope, checks current scoped board-read authority, validates the bounded shape and computes the semantic digest. Repeat the read check before every receipt or coverage lookup, including retries. For the commit path, acquire shared write admission for the current serving generation from the cutover fence and hold it until commit or rollback has completed.
2. Begin an explicit transaction. The first statement is `SELECT ... FROM boards WHERE guild_id = ? AND board_id = ? FOR UPDATE` on the scoped board row. When the operation has a quota effect, the scoped guild capacity row is locked first (contract §3.4), then the board row, then dependent rows in key order. No plain read of mutable data comes before the lock, so every later read sees state at or after the lock grant. This is a design rule; its effect under both engines needs the engine tests listed below.
3. Read the target storage generation in the same transaction and verify that the connection and generation match the admission granted by the cutover fence. Missing, stale or mismatched admission fails closed, before any write or receipt-dependent result from this path.
4. Look up the receipt by `(guild, board, lineage, actor, operationId)`. Exact digest match: return the original receipt, write nothing. Digest mismatch: idempotency conflict. Do this before the lineage and write checks, as contract §3 step 2 requires. If the receipt is absent and the lineage is not the active one, apply the persisted coverage rule of contract §5.
5. For a new operation require an affirmative action-specific write allow under the authoritative revocation fence held through commit; check that lifecycle allows writes; policy generation equals the generation the caller authorized against (else `POLICY_STALE`); base revision and object preconditions; quota.
6. Run the decision step and the bounded session recheck under that authority fence; fail closed if either authority or the fence is unavailable.
7. Before writing, use a trusted, bounded caller-supplied extractor on the locked state and the exact canonical state and event to be written. Validate every asset reference in the proposed event and every reference added to or changed in the proposed state, including a new attachment to an asset already used elsewhere on the board. Resolve every reference in the resulting state and event to a finalized row in the same guild and board. For each event reference and each added or changed state reference, verify that the asset is currently permitted for this operation under T0 §6 and T9, using trusted asset attribution and current authoritative T9 markers. Hold the applicable asset and T9 guild, board and subject deletion fences through commit, taking dependent locks in the order in step 2. Roll back on a fenced or otherwise denied reference, an incomplete manifest, unavailable fences or missing, stale or gapped deletion coverage.
8. Write, in foreign-key order: receipt, accepted event, outbox row (`pending`), board row (checked increment of the revision, new canonical state), audit row, quota effects. The revision increment is checked against unsigned 64-bit exhaustion and fails closed.
9. `COMMIT`. To release a new acknowledgment or an outbox event, follow D2 for current-generation release admission, witness verification and the T0/T9 read-release fence through handoff. A failed proof leaves the outcome unresolved.

**Storage cutover fence (contract §5).** An authority independent of the recoverable SQL state controls generation-scoped writer access at the database boundary and release admission at the serving transport boundary. Each generation uses separate writer credentials, and serving writers, including jobs, can write only through that generation's gate. To promote a candidate, close old-generation admission to new writes and releases. At the transport boundary, drain admitted handoffs or revoke admission and verify transport exclusion, including for paused workers and queued data. Handoffs have a finite deadline, and a timeout requires verified exclusion before promotion.

Disable new write-capable connections to the old generation and drain or forcibly terminate all old writer sessions, including pooled connections. Wait for the engine to finish committing or rolling back every in-flight write. A lost connection, token expiry or missing ACK leaves that outcome uncertain. Prevent the old generation from reopening writer access or release admission, including after restart or network recovery. Quiesce old-generation publishers and collectors before granting the candidate access to any shared object store. The candidate starts with final-object collection disabled until it establishes the independent reachability and pin coverage in D5. Promotion is exclusive with both kinds of admission. Verify exclusion and satisfy the contract §5 integrity, deletion, lineage and receipt coverage checks for the actual recovered cut before promoting the candidate or opening either gate. If exclusion cannot be verified, the candidate stays isolated. The deployment and Data Engineering owners must demonstrate this fence before serving writes or releases, including a stale worker that still has a valid session and can reach the old endpoint.

Failure behavior:

| Failure | Behavior |
| --- | --- |
| Lock wait timeout (1205) | The engine rolls back only the statement. The package issues an explicit `ROLLBACK` for the whole transaction and treats the attempt as failed. It never continues or commits after a statement-level timeout. |
| Deadlock (1213) or serialization failure | Whole transaction rolled back by the engine. Bounded retry (at most three attempts, jittered, inside the total deadline); each retry re-runs steps 1–9, including current authorization and storage admission. |
| Duplicate-key race on the receipt | Roll back, then re-run from step 1 on the same identity; the next pass consults the currently admitted inventory. |
| Error before `COMMIT` was sent | `ROLLBACK`. The outcome is proven not committed. No revision, receipt, outbox or capacity is consumed. |
| `COMMIT` sent, no answer (timeout, connection loss) | Outcome unresolved. The API returns the safe `DEPENDENCY_UNAVAILABLE`. The package does not conclude that nothing was committed, even if a lookup on a new connection finds no receipt, because the original commit might still complete. |
| Client retries with the same `operationId` | In the same serving generation the retry waits behind a commit still in flight on the board lock. The unique receipt key is the second guard. After a cutover, use only the current admitted inventory and the persisted coverage rule of contract §5. |
| Storage admission unavailable, or storage generation or schema identity mismatch | No commit and no witness; the process stays isolated. |
| Disk full or log failure | The transaction fails; nothing is acknowledged. The package does not retry into a full disk without backoff. |
| Denial (authorization, scope, stale, quota) | Rollback or no transaction. No receipt, event, outbox or acceptance audit. Bounded denial telemetry is written outside this transaction, after the rollback; its failure never changes the outcome. |
| Process crash before or after `COMMIT` | InnoDB recovery applies or discards the whole transaction. Restart reopens the persisted lineage and coverage (contract §5). |

The save status shown to the user requires a released acknowledgment for the active document before showing an operation as saved. Preserve the same identity, digest and preconditions while the outcome is pending. A retry settles an uncertain attempt only when an authoritative receipt or definitive coverage evidence establishes its outcome under contract §5 and D2's read-release checks. After disaster recovery, an absent historical receipt with incomplete coverage returns `DEPENDENCY_UNAVAILABLE` under those checks and the outcome can remain unknown indefinitely. A matching receipt from a retired lineage settles only its original operation. T7 owns the display and reconciliation flow below.

Time: the commit path and audit rows use database server time in UTC (`UTC_TIMESTAMP(6)`), not client time. Grant expiry also uses server time.

Unproven until an engine runs it: the lock-first read rule under each engine's default isolation level; that error 1205 leaves the transaction open as documented; the three-attempt retry bound under contention; and the T1 policy-contention cases that the existing evidence lists as unexecuted. These are the first engine tests of the implementation.

### D4. Snapshots, checkpoints and compaction

**Snapshots.** A snapshot is taken for a board's active lineage when either condition holds, checked after a commit and by a periodic scan:

- 500 accepted operations (revisions) since the newest snapshot cut, or
- 5 minutes of editing, meaning at least 5 minutes of server time since the newest snapshot cut or since the first revision after it, with at least one revision accepted since the cut. An idle board takes no snapshot.

Snapshot protocol (contract §4): one short transaction locks the scoped board/policy fence, reads state, lineage, revision, codec and the complete finalized asset manifest, and records a durable scoped lineage-and-revision recovery cut pin plus `asset_pins` for every manifest entry before releasing the lock. The cut pin is required even for an empty asset manifest; compaction must preserve the tail needed by every live cut pin. The pin records its owner and expiry, with bounded staging and renewal; an expired or reclaimed pin cannot be used for publication. The snapshot bytes are staged, hashed, synced and verified as in D5. The manifest comes from a caller-supplied function that reads asset references from canonical state; the database package never parses elements.

For both automatic snapshots and named checkpoints, capture trusted proof binding the applied deletion cut to the exact scoped snapshot identity, lineage, revision, canonical content and immutable asset/reference manifest. In the publication transaction, serialize with T9 guild, board and subject deletion. Recheck board lifecycle, verify that the owned cut pin and all required asset pins are still live, and verify uninterrupted marker coverage through the publication fence using the authoritative deletion source. Apply this check even when the asset manifest is empty. If new markers affect the staged content or any references, reconcile the cut, regenerate the bytes, manifest and bound proof, or discard the stage. Use a fresh object reference for reconciled bytes. Reverify the new projection and its surviving asset reachability at final publication. If preparation runs outside the fence, repeat the fenced recheck before publishing. Missing, stale, gapped or unapplied deletion evidence, or a guild or board deletion fence, blocks publication.

Recheck the exact live D5 object claim and verified installation under the publication fence. Only after these checks pass, atomically insert the retained `snapshots` row and `snapshot_assets` edges and replace the pins with retained references. A crash leaves pins and unreferenced private bytes for fenced reconciliation after expiry and a grace period. An exact retry at the same cut must satisfy the same checks. Revalidate a retained snapshot against current T9 markers before it can serve as a replay base or justify compaction. After a later deletion, withhold an affected base until it is reconciled or a safe replacement is verified; keep all T0/T9 release checks for replay.

Alternative: a non-locking consistent-snapshot read for the cut. Rejected as the primary path because the pins would be taken after the read and could race with asset release; the short lock closes that race at a bounded cost.

**Named checkpoints.** A checkpoint is a snapshot with a label and authorized actor, created on demand through the same path. Require trusted proof binding it to the exact scoped checkpoint. Under the publication fence recheck current checkpoint authority, board lifecycle and current deletion markers. Reconcile any newly fenced content and references under the shared snapshot protocol; if proof or coverage is unavailable, do not publish. Contract §5 also allows an independently established earlier cut with all relevant markers applied. Publication must serialize with deletion and authorization changes. Checkpoints are never removed or compacted by the automatic jobs.

**Retention of snapshots.** The newest verified automatic snapshot of each lineage and all checkpoints are kept. Pruning older automatic snapshots needs an approved retention policy and stays open (decider: the privacy decision owner with T5/T9/T11).

**Event compaction.** Events may be compacted only when all of these hold:

1. The event is older than 30 days, by the server commit time of the event.
2. A verified retained snapshot eligible as a replay base under the current deletion fence exists at a cut at or after the event's revision. Compaction removes only a contiguous oldest prefix and preserves a continuous tail from the snapshot chosen as the replay base to the head, as well as the tails required by live pins and authorized replay windows. Retained older snapshots and checkpoints remain self-contained restore points at their own cuts; they do not require a continuous tail to the head.
3. A backup covers the event and the covering snapshot: a restore-verified (in isolation) backup manifest that records the SQL and log chain containing them and the asset digests (contract §5). This evidence must come from a source independent of the database being compacted, because a restored database cannot vouch for itself.
4. No unfinished outbox row, recovery pin, authorized replay window or backup pin refers to the event.
5. The retention rules that the contract requires are approved. The 30 days here is a lead proposal, not an approved retention policy; it needs the owner approval that contract §6 demands before compaction is enabled.

Compaction runs in bounded, resumable batches, oldest first, and records its progress. Serialize each batch with T9 deletion. Under the ordered compaction and deletion fences and in one transaction, recheck all eligibility conditions, preserve the required suppression, deletion and audit evidence independently of the rows being removed, and delete eligible terminal outbox rows (`delivered` or `suppressed`) before deleting their events in foreign-key order. Pending outbox rows and their events remain protected. After compaction, history before the oldest retained event is available at eligible retained snapshot cuts. A client older than that horizon gets an eligible snapshot, subject to the T0/T9 release checks. Preserve original receipts and their scoped lineage references for the life of the retained board, including retired lineages. Capacity pressure never expires them. Earlier receipt expiry requires a separately approved T0-compatible retry and recovery contract. Lineage removal must preserve those references.

### D5. Assets

**Storage.** A private directory outside any web root, owned by the service account, with directories mode 0700, writable stages mode 0600 and finalized files mode 0400. The `quarantine/` and `objects/` directories are on the same filesystem. Finalized assets and snapshots share one object namespace. Final names are the random 128-bit `object_ref` only (sharded by its first two hex digits); no guild, board, user, original filename or content type appears in a path. The mapping from scope to object exists only in SQL. The root path is deployment configuration; adding it to `planning/configuration-contract.md` is a follow-up for the configuration owner. The API streams bytes after authorization; the web server never serves this directory.

**Identifiers and hashes.** `asset_id` and `object_ref` are 128-bit values from a cryptographically secure generator, matching the `BINARY(16)` columns. They are not derived from content. SHA-256 is computed over the stored bytes and stored as `canonical_digest` for integrity checks only. There is no content-addressed deduplication across boards or guilds, because a "this file already exists" answer would reveal data from another tenant. Board duplication copies bytes to a new object under a new asset ID in the destination scope, re-verifies the digest and counts against the destination guild's quota.

**Immutable publication.** Carry forward the guarantees of [DEC-0010](../architecture-controls/decisions.json) and the [private asset publisher](../verification/t5-private-assets.md), adapted to the shared store and its random object references. Before installing bytes, record a durable claim keyed by `object_ref`, unique across both object kinds, binding the kind, guild, board, logical asset or snapshot identity and the verified length and digest. This is internal stage ownership and grants no access to the object. Serialize installation, retries and cleanup using that claim under the ordered publication fence. Charge both quarantine and publication stages against the staging budget until removal is verified.

For atomic no-clobber installation, exclusively create a private stage in the destination shard, verify the persisted bytes and sync the file, then install it with a same-directory hard link and sync the directory after removing this attempt's stage. Anchor operations in a trusted directory and check existing files for safe ownership, type and mode without following links. When the final name is occupied, allow success only for the same scoped owner and exact publication intent; verify length and SHA-256 and sync the file and directory again before confirming the retry. A different owner or mismatched object is a conflict even if a different owner's bytes match. An unsafe or unverifiable entry leaves publication unavailable. A failed publication never replaces or deletes the occupied destination. Keep the ownership record while any reference or pin remains or the bytes await fenced reclamation.

Before either an asset or a snapshot can gain a SQL reference, verify durability of the directory chain as well as the installed file. Use a durably provisioned chain or, after syncing the shard, sync the parent of every newly created directory and every directory whose entry has unverified durability, up to a verified durable ancestor. Keep the chain stable through SQL publication. Apply this check on exact retries too. Finding an existing directory does not prove its entry is durable. A failed or unverifiable sync leaves the object private and blocks SQL publication. See [`fsync(2)`](https://man7.org/linux/man-pages/man2/fsync.2.html#DESCRIPTION).

**Accepted content.** PNG, JPEG, GIF and WebP only. SVG is rejected because it can carry script (MDN, above). The type is decided by the bytes (signature and full decode), never by the declared content type or file name. PNG is accepted only as a static image: parse its bounded chunk structure through `IEND` and reject PNGs containing `acTL`, `fcTL` or `fdAT` chunks, even if the default image alone decodes successfully. The stored `content_type` is one of four fixed strings from the detected type, and no client filename is stored. The decode must succeed completely and no bytes may follow the format's final marker. Rejecting appended data closes a polyglot path. Metadata stripping (for example camera location) is open (decider: T9 privacy with T5). See the [PNG animation specification](https://www.w3.org/TR/png-3/#apng-frame-based-animation).

**Limits.** Each file is limited to 10 MiB (10,485,760 bytes) and a canvas of 40 megapixels (width times height at most 40,000,000). For every accepted animation (GIF or WebP), detect animation from the file structure, validate every frame and enforce the 40,000,000-pixel limit cumulatively over all decoded frames during decoding. Count each frame's decoded area, including full canvas frames when the decoder materializes them, and check the remaining budget before allocating or decoding the next frame. Limit each server (guild) to 500 MiB (524,288,000 bytes) of asset bytes. Count bytes while streaming and abort at the first byte over the limit. Use the declared `Content-Length` only as an early hint and read dimensions from the header before allocating decoded storage. Decoding runs in a separate process with its own memory and time cap. Choosing a decoder requires dependency review under `docs/license-supply-chain-policy.md`. A decoded 40-megapixel image at 4 bytes per pixel is about 160 MB per concurrent decode (arithmetic, not a measurement), so the concurrent decode count must be finite and is open (decider: T11 with Security Engineering).

**Quota.** The 500 MiB limit counts finalized asset bytes plus in-flight reservations. The count lives on a scoped guild capacity row changed in the same transaction as the asset row, so concurrent uploads cannot exceed it. Reservation is taken before the body is accepted (declared length, or 10 MiB when unknown) and is released on failure, abort or expiry. Refusal at the limit is `RATE_LIMITED` as in contract §3. Migration 0001 has no capacity or reservation relation, so a later migration adds them (see follow-up). Whether bytes of an asset that is deleted but still retained count against the quota depends on the retention ADR and is open.

**Upload protocol (finalization).**

1. Authorize the scoped upload and check guild and board lifecycle. Reserve capacity in SQL, record scoped stage ownership and expiry against a finite staging budget, and bind the stage to the trusted, server-derived attribution needed to identify applicable T9 subject markers.
2. Stream into a new quarantine file with exclusive create, counting bytes; stop at the limit.
3. Flush the file to disk; run detection, decode and limits on the staged bytes; compute SHA-256.
4. Install and verify the object using the immutable publication protocol above.
5. In one SQL transaction lock the guild capacity row, then the scoped board/policy fence. Revalidate current action-specific upload allow under the authority fence, guild and board deletion fences and lifecycle. Also serialize finalization through commit with applicable T9 subject deletion, using the bound stage attribution and current authoritative markers. Even if ordinary upload permission still passes, a covering marker or missing, stale or gapped marker coverage blocks publication. Recheck the exact live object claim and verified installation. Verify the reservation belongs to this upload, is unexpired and covers the actual byte count. If all checks pass, atomically convert it into used bytes and insert the `assets` row with the scoped attribution needed for later deletion. Otherwise refuse publication. Block finalization until the required fences are available.
6. Return the opaque asset ID.

A crash before step 5 can leave private unreferenced bytes, their ownership claim and an expiring reservation. Expiration of the reservation does not release the staging-budget charge for bytes still on disk; that charge remains until reclamation is confirmed. SQL references become reachable only after the verified file exists. A file is never served from quarantine.

Board duplication must preserve the attribution needed for deletion and apply the same publication rules to copied assets. Check the applicable T9 fences in the source and destination scopes through publication of the new references.

**Read.** The API authorizes the board and the asset for every release, including every queued chunk (T0 and T9). The package looks up the row by `(guild, board, asset_id)`, builds the path only from the 32 hex digits of the stored `object_ref`, opens it without following links, and confirms the resolved path is inside the root. Length is checked on every read; the digest is re-verified at finalization, snapshot publication, backup, restore and by a periodic scrub, not on every read. A mismatch marks the object unavailable and raises an alert. Response headers must carry the fixed stored content type and `X-Content-Type-Options: nosniff`; that is a handoff to the API owner and browser behavior with it is unproven.

**Orphan cleanup.** A job reconciles quarantine stages as well as the object directory, including private publication stages. It tracks scoped stage ownership, actual bytes and expiry, and under the same ordered publication fence reclaims expired abandoned stages only after verifying they cannot still publish. Staged bytes remain charged to a finite staging budget until deletion is confirmed, even after quota reservation expiry; admission stops when that budget is exhausted.

For final objects, compare names with current ownership claims, `assets.object_ref` and `snapshots.object_ref`. Under current storage write admission and the ordered publication fence, verify for the exact object in the shared namespace that there is no live publication, no reference or pin in the serving inventory, and that the object is older than a grace period longer than the maximum stage time plus the transaction deadline. Also verify current, complete reachability and pin evidence for each retained generation and backup that depends on the shared store, from an authoritative source independent of the restored SQL cut. This includes in-progress backup pins and any retained history or snapshot that still needs those bytes (T0 §6). Order the evidence check and removal against changes to reachability, pins and dependent cuts, including registration of new backups and recovery candidates. Remove the object only when all those checks prove it unneeded, and hold this protection through durable removal. Release its ownership record only after verifying durable removal. Absence from the promoted SQL inventory is insufficient. After promotion and during normal operation, keep final-object collection disabled wherever coverage is missing, stale or incomplete.

Cleanup is retryable and bounded. The grace period and the reservation expiry are open (decider: T11 with Data Engineering) and must be set before the upload path is enabled. Physical purge of deleted data is the retention ADR's.

## Contracts and security implications

Follow-up migrations are additive and forward-only.

- (a) Server-time commit timestamps on accepted events and snapshots for the 30-day and 5-minute rules.
- (b) Guild capacity and upload reservation relations.
- (c) Any stored width and height per asset.
- (d) Durable scoped cut pins and deletion proof for both snapshot kinds.
- (e) Scoped stage and shared object ownership, expiry, staging budget accounting and T9 attribution for staged and published assets.
- (f) The per-migration journal table and verified bootstrap from the 0001 installation record.
- (g) The terminal `suppressed` outbox state and its evidence reference, extending the `pending` and `delivered` states in migration 0001. Existing rows retain their dispositions.

Security effects:

- Tenant isolation: every statement, lock, object path lookup and pin uses the scoped composite key; IDs from clients are never trusted; no cross-tenant deduplication; denial answers use the T0/T9 concealment mapping.
- Least privilege: the writer account has no DDL; the migration runner is a separate account and process; backup and audit accounts are separate.
- SQL injection: values go through prepared statements; no multiple statements.
- Uploads: content-based type detection, full decode, byte and pixel limits enforced during streaming and decoding, decoder isolated in a process, no SVG, no client path or filename on disk, private non-web storage, authorization at each release.
- Availability: guild quota and bounded reservations limit one guild's ability to fill the disk; the finite concurrent-decode and stage bounds are open and block the upload path until set (contract §4).
- Integrity: SHA-256 and length at the listed points; a restore or promotion never publishes missing or mismatched bytes.
- Audit and privacy: denial telemetry cannot create accepted state; this ADR sets no retention periods for deleted data or backups.

## Consumer handoffs and acceptance

No consumer has reviewed this ADR. Nothing below is an approval; it lists what each consumer must check.

| Consumer | Needs to confirm |
| --- | --- |
| Antigravity 1 (API) | The D2 operations, outcomes and decision-step shape. The revocation fence, session recheck and generation admission through transport handoff. Asset response headers, streaming and per-chunk authorization. |
| Antigravity 2 (`packages/contracts`) | Which outcomes become T0 errors and wire types; digest conformance vectors (contract §3 step 1). |
| T3/T4/T8 | Canonical codec and complete asset reference extraction from state and events; wire behavior for unresolved commits and replay older than the compaction horizon. |
| T7 | Keep unresolved operations pending when receipt coverage is incomplete, including after recovery and rejoin. Offer deliberate reconciliation after rejoin. An independently authorized new intent uses a new operation ID and current-lineage preconditions. Never replay an old intent into a new lineage or use a historical receipt to mark the restored document saved. |
| T9 | Denial telemetry, acceptance audit, suppression evidence, asset attribution and subject deletion fencing for content commits and asset publication. Metadata stripping and privacy sign-off for the retention-related proposals. |
| T10/T11 | Asset root, filesystem and fsync behavior on the VPS; storage generation fencing at cutover with Data Engineering; backup manifests and independent shared-store reachability and pin evidence; capacity and decoder concurrency; reservation and grace periods. |
| Data Engineering | Engine tests below; the follow-up migrations. |

Acceptance for the implementation work that follows from this ADR (not for the ADR itself):

- Migration tests for journal bootstrap, multiple ordered IDs and digests, interruption and retry, and the unchanged 0001 verifier. At driver adoption test the explicitly selected Unix socket and TCP with a trusted certificate matching the configured DNS hostname, a trusted certificate for a different name, an untrusted chain, IPv4 and IPv6 literals and aliases, and failure without plaintext fallback.
- Engine tests on MySQL 8.4 and MariaDB 11.4 for: startup isolation with unsafe or unreadable durability settings, including unsafe `sync_binlog` with `log_bin` enabled and a passing case with `log_bin` disabled and InnoDB flush set to 1; lock-first ordering; error 1205 and 1213 handling; crash before and after `COMMIT`; retry with the same operation ID after a lost acknowledgment; two concurrent identical operations; policy change racing a commit; denial leaves no row in any table. Cutover tests must cover a stale worker with a valid session and a reachable old endpoint, pooled writers, a commit with an uncertain response during drain, and failed isolation that prevents promotion. Verify the stale worker creates no accepted state on the old generation after cutover.
- For release cutover, pause a new ACK and an outbox release after witness validation, with recipient read access still valid, and attempt promotion to a recovered cut that lacks the operation. In the drain case, verify promotion waits until handoff completes. In the revocation case, verify transport exclusion before promotion and confirm the paused worker cannot hand off either result when it resumes. For receipt results, verify that a pre-cutover lookup cannot settle an outcome after cutover without a lookup on the admitted inventory.
- After an accepted commit, lose the ACK and promote a cut from before the commit with incomplete receipt coverage. Retry the original identity after rejoin. Verify `DEPENDENCY_UNAVAILABLE`, pending save status and no reapplication of old intent. With a matching retained receipt, verify historical acceptance only. With proven complete coverage and an absent retired receipt, verify `LINEAGE_CHANGED` and deliberate reconciliation on the current document.
- Snapshot and compaction tests with an early retained checkpoint and later replay base, authorized replay windows, empty-manifest cut pins, interruption, concurrent deletion at checkpoint and automatic snapshot publication (including a subject's text with no assets), missing or gapped markers, invalidation of a retained replay base, an incomplete backup, and delivered versus pending outbox rows against migration 0001. Verify an unsafe stage creates no retained references and cannot enable replay or compaction.
- After the outbox migration, test a permanently suppressed oldest pending event on an active lineage and an event fenced by lineage retirement. Pause a claimed release while the applicable fence takes effect and verify that it cannot hand off. Once the remaining compaction conditions hold, verify that the suppressed row retires before its event and later eligible events can retire, with the receipt and required evidence still present. Temporary denial, partial suppression and uncertain evidence must leave pending work protected.
- Object publication tests for occupied final names in both directions across assets and snapshots, including identical bytes from different owners, and exact retries with matching bytes, a length mismatch and a digest mismatch. Verify the occupied bytes and their existing references stay intact and a conflicted attempt creates no SQL reference.
- Test first publication into a new shard for both object kinds. Interrupt or fail publication after the shard sync but before the parent sync and verify that no SQL reference appears. Retry with the shard already present and verify that success requires a durable chain and that the bytes remain readable after recovery.
- Asset tests: type spoofing, SVG, polyglot, trailing bytes, oversize stream, 40-megapixel and decompression-bomb inputs, path traversal, concurrent uploads at the quota edge, crash at each step, expired reservations and abandoned quarantine reclamation, revocation and deletion during finalization, cross-guild read and delete.
- Test a subject marker recorded after validation while ordinary upload permission still passes. Verify that finalization creates no reachable asset row and converts no reservation into used capacity. Also cover missing marker coverage, an unrelated subject marker and a copied asset fenced in its source scope before the destination reference is published.
- With ordinary edit permission still valid, test adding a reference to a fenced asset whose finalized row is retained for history and adding a new reference to a different board. Exercise proposed state and event references, including an event-only reference and a new attachment to an asset already in the state. Race a marker against commit and verify that it either takes effect first and blocks the operation or waits until the commit finishes. A denied operation leaves no receipt, event, outbox, state change, acceptance audit or quota effect. A permitted same-board reference succeeds.
- With a retained cut still depending on the shared store, promote an older SQL cut that omits the object, ownership claim and pin. Verify that a surviving external pin protects the bytes, that missing or stale coverage blocks collection even without a visible pin, and that a concurrent pin or backup registration is fenced against removal. Apply this to shared asset and snapshot objects. Once complete evidence proves a grace-eligible object unneeded, verify durable removal.
- Reject an animated PNG with a valid canvas and excessive total frame pixels, even when its default image decodes. Accept a valid static PNG within the bounds, and test GIF and WebP animations that cross the budget only after multiple frames.
- Isolated restore of SQL plus assets with measured RPO and RTO (contract §6), run on the target VPS.

## Consequences and follow-up

Same-identity retries preserve deduplication and can leave an operation pending indefinitely if receipt coverage is incomplete. The board lock is held through the decision and reference checks, which limits write throughput on a single hot board and needs a measurement. The strict upload rules reject some valid-looking files. Compaction requires retention approval and backup evidence. Shared-store collection requires independent coverage of every cut that still depends on those bytes.

Decided by this ADR (proposal pending review): engines and versions, driver and its settings, no ORM, the own migration runner and its separation from the API, the package location, the interface operations, the commit order and failure behavior, the snapshot trigger and protocol, checkpoint behavior, the compaction conditions, receipt lifetime, and the asset storage, format, limit and quota rules.

Open items and who decides:

| Item | Decider |
| --- | --- |
| Approved retention for the 30-day event window, older automatic snapshots, orphans, deleted assets and backups; whether retained deleted assets count against the quota | Privacy decision owner (designated by the maintainer) with T5, T9, T11 and legal review. Retention of deleted data and backups is a separate ADR. |
| Approved quotas as policy (the 500 MiB, 10 MiB and 40-megapixel figures are lead proposals) and per-board or per-user caps | Owner approval, with T11 for the measured envelope. |
| Session and revocation state location, authoritative action fence and cheap recheck | T1/T2 and Antigravity 1 |
| Stage duration, reservation expiry, orphan grace period, concurrent decode and upload counts, snapshot transfer limits, snapshot and event storage capacity | T11 with Data Engineering and Security Engineering |
| Image decoder library | New dependency review (T5 with T9) |
| Metadata stripping | T9 with T5 |
| Where independent backup coverage and shared-store reachability and pin evidence are stored and how they are authenticated | T11 with T5 |
| Asset root in the configuration contract | Configuration owner |
| Follow-up migrations (a) through (g) above | T5 implementation under review |
| Retry bound of three, 500 operations and 5 minutes as tuned values | T5 after the first load measurement |

Not proven for this proposal: driver and engine integration, cutover enforcement, the shared asset and snapshot store on the VPS, real quota-edge concurrency, decoder resource use, backup and restore timing, and any Discord or GoDaddy behavior. The existing asset publisher has separate local filesystem evidence. Review by Data Engineering, security and the consumers above, the repository gates on the pull request, and merge are pending.
