# Database

[GB-T5.S1 §§1–2](../docs/specifications/GB-T5-S1-persistence-recovery-contract.md)
defines the scope and recovery rules for [migration 0001](migrations/0001_initial_innodb.sql).
MySQL Community 8.4.11 and MariaDB 11.4.13-MariaDB-ubu2404 have separate
catalog manifests. Other versions require separately verified manifests.

Guild, channel and user selectors use exact decimal bytes, with a 20-byte
storage bound. Canonical UUID selectors use their 16 decoded bytes. Validate
the T0 representations before selecting or persisting IDs. SQL counters use
unsigned 64-bit integers. Consumers must round-trip counters as decimal
strings or lossless integers and check increments before writing. The codec
and record version columns admit v1.

The board is created in one transaction with a temporary `initializing` row,
its lineage and its scoped receipt-coverage cut. Set both scoped pointers
as part of activation. Completeness rows are affirmative evidence for a
specific lineage under the board's published proof. Absence defaults to
unknown where the recovery contract requires it. Scoped logical rules and
grants belong to `board_policy_rules`. The authoritative transaction must
advance the board fence on policy changes.

Receipt identity and accepted revision are unique within their defined scope.
Events bind that exact identity and revision. An outbox entry pins its event.
Compacting a delivered event after approved retention checks leaves its
receipt intact. The snapshot object and finalized asset locators represent
privately published immutable objects. Insert them after publication and
verification. Snapshot edges bind the manifest and its assets to the same
board. Pins identify their same-board lineage, cut and owning operation.

## Install and recover v1 in isolation

Create a dedicated empty database on a privately configured supported engine
with TCP disabled, using trusted binaries. Keep the generation isolated
from application access while installing or repairing. Obtain its 128-bit
generation ID from trusted state independent of the schema. Provide local
socket credentials through the fixture account. Use a trusted migration
principal with complete visibility of this database's catalog and exclusive
DDL/journal authority. Separate migration, writer, backup and audit grants.

```bash
python3 database/verify_initial_schema.py \
  --client /absolute/path/to/mysql --socket /absolute/path/to/private.sock \
  --user fixture_user --database guildboard_fixture \
  --generation 0123456789abcdef0123456789abcdef --apply
```

Use the MariaDB distribution's `mariadb` client for that engine. Keep the
same trusted generation ID on retry. Omit `--apply` to require a matching
activated v1 journal and catalog without writing durable changes. An initial
activation records the `schema-v1` compatibility identifier for this empty
generation. Runtime startup and actual serving binary compatibility will
need to consume that identifier and enforce fencing.

A connection-held lock serializes this tool's work on the selected database.
The journal binds the immutable SQL digest, v0→v1, generation, migration
owner epoch and ordered completed step. Each autocommitted statement has a
reviewable catalog postcondition derived from complete engine SHOW CREATE
output. A retry accepts the recorded prefix or exactly the next catalog
prefix if its DDL committed before progress was recorded. It requires empty
application tables until activation. A verification failure keeps the
generation isolated. Preserve its journal and catalog, review the discrepancy,
and use a separately verified forward repair or a new isolated generation
from a trusted empty v0 source. After activation use an approved recovery
procedure with a declared loss cut and T9 fences. v0 is empty. There is no
historical nonempty release upgrade, backfill, or contraction in migration 0001.

Run the focused tests on a **disposable SQL instance** with
`GB_SCHEMA_CLIENT`, `GB_SCHEMA_SOCKET` and `GB_SCHEMA_USER` set. Use an
isolated fixture administrator. The tests create and drop uniquely named
synthetic databases and a read-only fixture account, and verify that the
read-only principal cannot create any migration object.

```bash
python3 -B -m unittest discover -s tests/verification -p test_t5_initial_schema.py -v
```

## Database package and forward-only migration runner

Authoritative requirements live in
[ADR 0300](../docs/adr/0300-database-storage-and-recovery.md) and
[GB-T5.S1](../docs/specifications/GB-T5-S1-persistence-recovery-contract.md).
The `@guildboard/database` TypeScript package (`database/package.json`) pins
`mysql2` `3.27.0` and implements:

- **Transport and driver hardening** (`src/transport.ts`, `src/client.ts`):
  TCP connections require an explicit DNS hostname (rejecting IPv4/IPv6 literals
  and numeric aliases before connecting), explicit CA certificates,
  `rejectUnauthorized: true`, and `verifyIdentity: true`, with no plaintext
  fallback and no URL query-string overrides. Only an explicitly selected local
  Unix socket (`mode: "socket"`) bypasses TCP TLS. Value-bearing statements run
  exclusively through `execute()` prepared statements with
  `multipleStatements: false`, `supportBigNumbers: true`, and
  `bigNumberStrings: true`, paired with checked unsigned 64-bit counters
  (`src/counters.ts`). The generic `DATABASE_URL` parser in `packages/config`
  remains unchanged.
- **Startup and promotion admission** (`src/admission.ts`):
  reserve a dedicated connection for the entire check. Admission requires
  idle autocommit and isolates on active or unknown transaction status without
  ending caller transactions. Admission and the migration runner then set
  session isolation to `REPEATABLE READ` before reading storage records.
  Each autocommit read gets a fresh snapshot of committed data. Both checks
  stop if the setting fails. Admission verifies the exact supported engine version,
  database name, effective global
  durability (`innodb_flush_log_at_trx_commit=1`, `sync_binlog=1` whenever
  `log_bin` is enabled, and MySQL `Innodb_redo_log_enabled=ON`), schema
  identity, storage generation, activated phase, and compatible binary set.
- **Forward-only migration runner and migration 0002** (`src/migrations.ts`,
  `src/runner.ts`, `src/cli.ts`,
  [`migrations/0002_storage_and_migration_journal.sql`](migrations/0002_storage_and_migration_journal.sql)):
  runs as a separate command (`npm --prefix database run migrate`) with the
  migration account, never at API startup. Migration 0001
  (`migrations/0001_initial_innodb.sql`), `schema_installation`, and
  `verify_initial_schema.py` remain unchanged. Migration 0002 adds the
  per-migration journal table `schema_migrations` (bootstrapped from the
  verified 0001 installation record) along with ADR 0300's additive schema
  items (a)–(g). Each step is fenced by a connection-held lock and monotonic
  `owner_epoch`, reconciles recorded progress against live catalog
  postconditions on retry after an interrupted DDL step, and fails closed on
  digest, generation, owner, or catalog drift.

Run the offline checks and unit tests with Node 24:

```bash
npm ci --ignore-scripts --prefix database
npm --prefix database run typecheck
npm --prefix database test
```

## Hosted engine CI

[`.github/workflows/database-engines.yml`](../.github/workflows/database-engines.yml)
runs on pull requests and pushes to `main` touching `database/**`,
`tests/verification/test_t5_*`, the captured `tests/verification/fixtures/t5-show-create.json`,
`scripts/verification/run_t5_engine_tests.py` or the workflow file. Each matrix
job installs Node 24 and `@guildboard/database` dependencies (`npm ci --ignore-scripts --prefix database`),
runs the package's typecheck and offline test suite, then starts digest-pinned
MySQL `8.4.11` or MariaDB `11.4.13-MariaDB-ubu2404` inside an isolated
`--network=none` container with `skip_networking=1`, effective-UID mode-`0700`
socket and `data` directories, `MYSQL_PWD` unset, `root@localhost` locked, and
a generated passwordless `localhost` fixture account.

The suites launch native SQL clients on the runner over the private Unix
socket. The MySQL client is extracted from the same digest-pinned image and
checked with `--no-defaults --no-login-paths`. The interrupted ALTER test
can then send `SIGKILL` directly to the client process that holds the migration
lock.

[`scripts/verification/run_t5_engine_tests.py`](../scripts/verification/run_t5_engine_tests.py)
executes `test_t5_initial_schema.py`, `test_t5_operation_transaction.py`, and
(with `--run-node-engine-suite`) the compiled `@guildboard/database` engine
suite (`database/dist/test/engine/migration_engine.js`) with
`GB_SCHEMA_CLIENT`, `GB_SCHEMA_SOCKET` and `GB_SCHEMA_USER`, and fails
the run if any test fails, errors or is skipped:

```bash
GB_DISPOSABLE_ENGINE=1 python3 -B scripts/verification/run_t5_engine_tests.py --use-existing-fixture --run-node-engine-suite
```

Migration 0002 supports only empty, offline installations. Isolate the server
on a private maintenance socket with networking disabled, drain all other
clients and set global `read_only=ON` before applying or retrying. Keep the
socket exclusive throughout. Only the migration account may bypass read-only
mode during this window. The runner checks those server settings, connection
count and absence of application rows before writing and advancing phases.
A nonempty source stays fenced pending a reviewed scoped backfill for existing
data, including asset charges and attribution. Never clear rows to pass this check.
After activation restore normal settings under isolation and revalidate the
schema-v2 binary before reopening. Recovery is forward repair or isolated
restore with a declared loss cut.

Both pinned engines have mandatory per-step `SHOW CREATE TABLE` digests.
Every accepted prefix includes unchanged 0001 tables. Admission needs catalog
visibility and read access to the installation and journal, including permission
to distinguish an absent journal on v1 from access denied.

Use the existing-fixture command only with `GB_DISPOSABLE_ENGINE=1` on an
exclusive disposable fixture. The engine tests toggle global read-only mode
and disable and re-enable MySQL redo to test admission. Never run them against
persistent data. The hosted container runner sets this variable itself.

Hosted CI execution is unproven until GitHub Actions
completes a green run on both engines. Passing synthetic fixture suites still do
not establish runtime authorization, uncertain-`COMMIT` recovery, daemon crash
durability, production account grants, Discord behavior, or GoDaddy VPS
operation.

Application authorization, transaction ordering, lifecycle transitions,
stable IDs, canonical payloads, quota admission and append-only audit
privileges require their own verification. The externally protected deletion
watermark and audit anchor are outside this schema. Restore, storage object
durability, outage behavior and a GoDaddy deployment require separate evidence.
