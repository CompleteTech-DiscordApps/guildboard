/**
 * Live MySQL 8.4.11 / MariaDB 11.4.13 engine verification suite for @guildboard/database.
 * Executed in hosted CI (.github/workflows/database-engines.yml) via scripts/verification/run_t5_engine_tests.py.
 * Never skips silently: missing GB_SCHEMA_* fixture env fails closed.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import path from "node:path";
import { test, before, after } from "node:test";
import { fileURLToPath } from "node:url";
import {
  loadMigrations,
  MIGRATION_0001_DIGEST,
  MIGRATION_0002_DIGEST,
  MigrationFencedError,
  openDatabaseConnection,
  runMigrations,
  verifyStorageAdmission,
} from "../../src/index.js";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const VERIFY_0001_PY = path.join(REPO_ROOT, "database/verify_initial_schema.py");
const GENERATION = "a".repeat(32);

function requireFixtureEnv(): { client: string; socket: string; user: string } {
  assert.equal(process.env.MYSQL_PWD, undefined, "MYSQL_PWD must not be set");
  const client = process.env.GB_SCHEMA_CLIENT;
  const socket = process.env.GB_SCHEMA_SOCKET;
  const user = process.env.GB_SCHEMA_USER;
  assert.ok(client && path.isAbsolute(client), "GB_SCHEMA_CLIENT must be an absolute path");
  assert.ok(socket && path.isAbsolute(socket), "GB_SCHEMA_SOCKET must be an absolute path");
  assert.ok(user && user.length > 0, "GB_SCHEMA_USER must be set");
  return { client, socket, user };
}

function runNativeSql(
  fixture: { client: string; socket: string; user: string },
  sql: string,
  database?: string,
): string {
  const args = ["--no-defaults"];
  if (path.basename(fixture.client) === "mysql") {
    args.push("--no-login-paths");
  }
  args.push(
    "--protocol=socket",
    `--socket=${fixture.socket}`,
    `--user=${fixture.user}`,
    "--batch",
    "--skip-column-names",
    "--unbuffered",
    "--skip-reconnect",
    "--binary-mode",
    "--connect-timeout=5",
  );
  if (database) {
    args.push(`--database=${database}`);
  }
  args.push("-e", sql);
  const res = spawnSync(fixture.client, args, { encoding: "utf8", timeout: 30000 });
  assert.equal(res.status, 0, `native SQL failed: ${res.stderr}`);
  return res.stdout.trim();
}

function createFresh0001Database(fixture: {
  client: string;
  socket: string;
  user: string;
}): string {
  const db = `gb144_${crypto.randomBytes(8).toString("hex")}`;
  runNativeSql(fixture, `CREATE DATABASE ${db}`);
  const initRes = spawnSync(
    "python3",
    [
      "-B",
      VERIFY_0001_PY,
      "--client",
      fixture.client,
      "--socket",
      fixture.socket,
      "--user",
      fixture.user,
      "--database",
      db,
      "--generation",
      GENERATION,
      "--apply",
    ],
    { encoding: "utf8", timeout: 60000 },
  );
  assert.equal(initRes.status, 0, `verify_initial_schema.py failed: ${initRes.stderr}`);
  return db;
}

// These global changes are confined to the disposable engine fixture.
let restoreWrites = false;
before(() => {
  const fixture = requireFixtureEnv();
  assert.equal(process.env.GB_DISPOSABLE_ENGINE, "1");
  assert.equal(
    runNativeSql(fixture, "SELECT @@global.skip_networking, @@global.read_only"),
    "1\t0",
  );
  runNativeSql(fixture, "SET GLOBAL read_only=ON");
  restoreWrites = true;
});
after(() => {
  if (restoreWrites) runNativeSql(requireFixtureEnv(), "SET GLOBAL read_only=OFF");
});

function request(db: string, version: 1 | 2) {
  return {
    expectedDatabase: db,
    expectedGeneration: GENERATION,
    expectedSchemaVersion: version,
    compatibleBinarySet: [`schema-v${version}`],
  };
}

test("clean 0001 -> 0002 upgrade, startup admission, and 0002 schema constraints on live engine", async () => {
  const fixture = requireFixtureEnv();
  const db = createFresh0001Database(fixture);
  try {
    const session = await openDatabaseConnection({
      mode: "socket",
      socketPath: fixture.socket,
      database: db,
      user: fixture.user,
    });
    try {
      assert.equal((await verifyStorageAdmission(session, request(db, 1))).status, "ready");
      // Verify mode fails closed with zero effects before 0002 is applied.
      await assert.rejects(
        () =>
          runMigrations(session, {
            database: db,
            generation: GENERATION,
            mode: "verify",
            targetVersion: 2,
          }),
        (err: unknown) =>
          err instanceof MigrationFencedError && err.code === "MIGRATION_NOT_ACTIVATED",
      );

      // Apply migration 0002 and capture real engine SHOW CREATE TABLE digests.
      const applied = await runMigrations(session, {
        database: db,
        generation: GENERATION,
        mode: "apply",
        targetVersion: 2,
        captureCatalogDigests: true,
      });
      assert.equal(applied.status, "applied");
      assert.equal(applied.completedSteps, 11);
      assert.deepEqual(Object.keys(applied.catalogDigests ?? {}).sort(), [
        "accepted_events",
        "asset_pins",
        "assets",
        "audit_events",
        "board_policy_rules",
        "boards",
        "channel_defaults",
        "deletion_jobs",
        "guild_capacity",
        "guilds",
        "lineages",
        "outbox",
        "receipt_coverage",
        "receipt_coverage_lineages",
        "receipts",
        "schema_installation",
        "schema_migrations",
        "shared_object_ownership",
        "snapshot_assets",
        "snapshot_cut_pins",
        "snapshots",
        "storage_object_stages",
        "storage_staging_budget",
        "upload_reservations",
      ]);

      // Idempotent retry in both apply and verify modes.
      const noop = await runMigrations(session, {
        database: db,
        generation: GENERATION,
        mode: "apply",
        targetVersion: 2,
      });
      assert.equal(noop.status, "already_activated");

      const verified = await runMigrations(session, {
        database: db,
        generation: GENERATION,
        mode: "verify",
        targetVersion: 2,
      });
      assert.equal(verified.status, "verified");

      // Preserve schema_installation (0001) untouched and verify bootstrapped journal rows.
      const inst = await session.execute(
        "SELECT HEX(migration_digest) AS digest, completed_steps, phase FROM schema_installation WHERE singleton = ?",
        [1],
      );
      assert.equal(inst.rows[0]?.digest, MIGRATION_0001_DIGEST);
      assert.equal(String(inst.rows[0]?.completed_steps), "20");
      assert.equal(inst.rows[0]?.phase, "activated");

      const journal = await session.execute(
        "SELECT migration_id, HEX(migration_digest) AS digest, phase FROM schema_migrations ORDER BY migration_id ASC",
        [],
      );
      assert.equal(journal.rows.length, 2);
      assert.equal(journal.rows[0]?.digest, MIGRATION_0001_DIGEST);
      assert.equal(journal.rows[1]?.digest, MIGRATION_0002_DIGEST);
      assert.equal(journal.rows[1]?.phase, "activated");

      // Verify startup admission on the live engine (flush=1, sync_binlog when log_bin=1, MySQL redo=ON).
      const reader = await openDatabaseConnection({
        mode: "socket",
        socketPath: fixture.socket,
        database: db,
        user: fixture.user,
      });
      try {
        const admission = await verifyStorageAdmission(reader, {
          expectedDatabase: db,
          expectedGeneration: GENERATION,
          expectedSchemaVersion: 2,
          compatibleBinarySet: ["schema-v2"],
        });
        assert.equal(admission.status, "ready", JSON.stringify(admission));

        assert.equal((await verifyStorageAdmission(reader, request(db, 1))).status, "isolated");
        if (admission.engine === "mysql") {
          await session.executeStatic("ALTER INSTANCE DISABLE INNODB REDO_LOG");
          try {
            const disabled = await verifyStorageAdmission(reader, request(db, 2));
            assert.equal(disabled.status, "isolated");
            assert.equal(disabled.reason, "MYSQL_REDO_DISABLED_OR_UNVERIFIABLE");
          } finally {
            await session.executeStatic("ALTER INSTANCE ENABLE INNODB REDO_LOG");
          }
          assert.equal((await verifyStorageAdmission(reader, request(db, 2))).status, "ready");
        }
      } finally {
        await reader.close();
      }
      // Exercise 0002 relational and CHECK constraints on real InnoDB.
      const board = Buffer.alloc(16, 0x11);
      const lineage = Buffer.alloc(16, 0x22);
      const proof = Buffer.alloc(16, 0x33);
      const opId = Buffer.alloc(16, 0x44);
      const assetId = Buffer.alloc(16, 0x55);
      const objectRef = Buffer.alloc(16, 0x66);
      const resId = Buffer.alloc(16, 0x77);
      const stageId = Buffer.alloc(16, 0x88);
      const digest32 = Buffer.alloc(32, 0xaa);

      await session.execute("INSERT INTO guilds VALUES (?, ?)", ["1", "active"]);
      await session.execute(
        "INSERT INTO boards (guild_id, board_id, name, lifecycle, active_revision, policy_generation, state_codec, canonical_state) " +
          "VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        ["1", board, "board", "initializing", 0n, 1n, 1, Buffer.from("state")],
      );
      await session.execute(
        "INSERT INTO lineages (guild_id, board_id, lineage_id, origin, initial_revision) VALUES (?, ?, ?, ?, ?)",
        ["1", board, lineage, "creation", 0n],
      );
      await session.execute("INSERT INTO receipt_coverage VALUES (?, ?, ?, ?, ?, ?, ?)", [
        "1",
        board,
        0n,
        proof,
        lineage,
        0n,
        Buffer.from("proof"),
      ]);
      await session.execute(
        "UPDATE boards SET lifecycle = ?, active_lineage_id = ?, recovery_generation = ?, coverage_proof_id = ? " +
          "WHERE guild_id = ? AND board_id = ?",
        ["active", lineage, 0n, proof, "1", board],
      );
      await session.execute("INSERT INTO receipts VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)", [
        "1",
        board,
        lineage,
        "8",
        opId,
        1n,
        1n,
        1,
        digest32,
        1,
        Buffer.from("rcpt"),
      ]);
      await session.execute(
        "INSERT INTO accepted_events (guild_id, board_id, lineage_id, revision, actor_user_id, operation_id, event_version, kind, canonical_payload, committed_at_utc) " +
          "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, UTC_TIMESTAMP(6))",
        ["1", board, lineage, 1n, "8", opId, 1, "edit", Buffer.from("payload")],
      );
      await session.execute(
        "INSERT INTO outbox (guild_id, board_id, lineage_id, revision, delivery_state) VALUES (?, ?, ?, ?, ?)",
        ["1", board, lineage, 1n, "pending"],
      );
      // Outbox transition to suppressed requires evidence ref + reason + timestamp.
      await assert.rejects(() =>
        session.execute(
          "UPDATE outbox SET delivery_state = ? WHERE guild_id = ? AND board_id = ? AND lineage_id = ? AND revision = ?",
          ["suppressed", "1", board, lineage, 1n],
        ),
      );
      await session.execute(
        "UPDATE outbox SET delivery_state = ?, suppression_reason = ?, suppression_evidence_ref = ?, suppressed_at_utc = UTC_TIMESTAMP(6) " +
          "WHERE guild_id = ? AND board_id = ? AND lineage_id = ? AND revision = ?",
        ["suppressed", "t9_subject_deleted", proof, "1", board, lineage, 1n],
      );

      // Guild capacity + upload reservation + 40MP asset dimension check + shared object ownership.
      await session.execute("INSERT INTO guild_capacity VALUES (?, ?, ?, ?, UTC_TIMESTAMP(6))", [
        "1",
        0n,
        1024n,
        524288000n,
      ]);
      await session.execute(
        "INSERT INTO upload_reservations VALUES (?, ?, ?, ?, ?, ?, UTC_TIMESTAMP(6), DATE_ADD(UTC_TIMESTAMP(6), INTERVAL 10 MINUTE))",
        ["1", board, resId, "8", 1024n, "active"],
      );
      // 40,000,001 pixels must be rejected by ck_asset_dimensions.
      await assert.rejects(() =>
        session.execute(
          "INSERT INTO assets (guild_id, board_id, asset_id, content_type, canonical_digest, byte_length, object_ref, width_px, height_px, subject_attribution) " +
            "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
          ["1", board, assetId, "image/png", digest32, 1024n, objectRef, 40000001, 1, "user:8"],
        ),
      );
      await session.execute(
        "INSERT INTO assets (guild_id, board_id, asset_id, content_type, canonical_digest, byte_length, object_ref, width_px, height_px, subject_attribution) " +
          "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        ["1", board, assetId, "image/png", digest32, 1024n, objectRef, 8000, 5000, "user:8"],
      );
      for (const pair of [
        [8000, null],
        [null, 5000],
      ] as const) {
        await assert.rejects(
          session.execute(
            "UPDATE assets SET width_px=?,height_px=? WHERE guild_id=? AND board_id=? AND asset_id=?",
            [...pair, "1", board, assetId],
          ),
          /ck_asset_dimensions/,
        );
      }
      await session.execute(
        "UPDATE assets SET width_px=NULL,height_px=NULL WHERE guild_id=? AND board_id=? AND asset_id=?",
        ["1", board, assetId],
      );
      await session.execute(
        "INSERT INTO storage_staging_budget VALUES (?, ?, ?, UNHEX(?), UTC_TIMESTAMP(6))",
        [1, 1024n, 104857600n, GENERATION],
      );
      await session.execute(
        "INSERT INTO storage_object_stages VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, UTC_TIMESTAMP(6), DATE_ADD(UTC_TIMESTAMP(6), INTERVAL 10 MINUTE))",
        [stageId, "asset", "1", board, assetId, objectRef, resId, "user:8", 1024n, "installed"],
      );
      await session.execute("INSERT INTO guilds VALUES (?,?)", ["2", "active"]);
      for (const [guild, id] of [
        ["2", board],
        ["1", proof],
      ] as const) {
        await session.execute(
          "INSERT INTO boards (guild_id,board_id,name,lifecycle,active_revision,policy_generation,state_codec,canonical_state) VALUES (?,?,?,?,?,?,?,?)",
          [guild, id, "other", "initializing", 0n, 1n, 1, Buffer.from("state")],
        );
      }
      for (const [guild, id, kind, logical] of [
        ["2", board, "asset", assetId],
        ["1", proof, "asset", assetId],
        ["1", board, "snapshot", assetId],
        ["1", board, "asset", proof],
      ] as const) {
        await assert.rejects(
          session.execute(
            "INSERT INTO shared_object_ownership VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, UTC_TIMESTAMP(6), UTC_TIMESTAMP(6))",
            [objectRef, kind, guild, id, logical, digest32, 1024n, stageId, "installed"],
          ),
          /fk_shared_obj_stage/,
        );
      }
      await session.execute(
        "INSERT INTO shared_object_ownership VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, UTC_TIMESTAMP(6), UTC_TIMESTAMP(6))",
        [objectRef, "asset", "1", board, assetId, digest32, 1024n, stageId, "installed"],
      );
      // Cross-kind duplicate object_ref must fail PRIMARY KEY uniqueness.
      await assert.rejects(() =>
        session.execute(
          "INSERT INTO shared_object_ownership VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, UTC_TIMESTAMP(6), UTC_TIMESTAMP(6))",
          [objectRef, "snapshot", "1", board, proof, digest32, 1024n, null, "installed"],
        ),
      );
      const snapshot = await openDatabaseConnection({
        mode: "socket",
        socketPath: fixture.socket,
        database: db,
        user: fixture.user,
      });
      try {
        await snapshot.executeStatic("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ");
        await snapshot.executeStatic("START TRANSACTION");
        const readJournal = () => snapshot.execute("SELECT migration_id FROM schema_migrations");
        assert.equal((await readJournal()).rows.length, 2);
        await session.execute(
          "INSERT INTO schema_migrations VALUES (3,2,3,UNHEX(?),UNHEX(?),'schema-v3',1,0,1,'planned',UTC_TIMESTAMP(6))",
          [MIGRATION_0002_DIGEST, GENERATION],
        );
        const stale = await verifyStorageAdmission(snapshot, request(db, 2));
        assert.equal(stale.status, "isolated");
        assert.equal(stale.reason, "UNSAFE_SESSION");
        // Admission must leave the caller's original snapshot intact.
        assert.equal((await readJournal()).rows.length, 2);
        await snapshot.executeStatic("ROLLBACK");
        assert.equal((await readJournal()).rows.length, 3);
        const fresh = await verifyStorageAdmission(snapshot, request(db, 2));
        assert.equal(fresh.status, "isolated");
        assert.equal(fresh.reason, "MIGRATION_INCOMPLETE");
      } finally {
        await snapshot.close();
      }
      await assert.rejects(
        runMigrations(session, {
          database: db,
          generation: GENERATION,
          mode: "verify",
          targetVersion: 2,
        }),
        { code: "UNSUPPORTED_JOURNAL" },
      );
    } finally {
      await session.close();
    }
  } finally {
    runNativeSql(fixture, `DROP DATABASE ${db}`);
  }
});

test("interrupted 0002 step retry, concurrent owner lock, and catalog drift fence on live engine", async () => {
  const fixture = requireFixtureEnv();
  const db = createFresh0001Database(fixture);
  const m2 = loadMigrations()[1]!;
  try {
    const session = await openDatabaseConnection({
      mode: "socket",
      socketPath: fixture.socket,
      database: db,
      user: fixture.user,
    });
    const contender = await openDatabaseConnection({
      mode: "socket",
      socketPath: fixture.socket,
      database: db,
      user: fixture.user,
    });
    try {
      // Simulate crash after DDL step 3 committed but while journal still records completed_steps = 2.
      await session.executeStatic("SET NAMES ascii COLLATE ascii_bin");
      await session.executeStatic(m2.statements[0]!);
      assert.equal((await verifyStorageAdmission(session, request(db, 1))).status, "isolated");
      await session.executeStatic(m2.statements[1]!);
      await session.executeStatic(m2.statements[2]!);
      await session.execute(
        "INSERT INTO schema_migrations VALUES (1, 0, 1, UNHEX(?), UNHEX(?), 'schema-v1', 1, 20, 20, 'activated', UTC_TIMESTAMP(6))",
        [MIGRATION_0001_DIGEST, GENERATION],
      );
      await session.execute(
        "INSERT INTO schema_migrations VALUES (2, 1, 2, UNHEX(?), UNHEX(?), 'schema-v2', 3, 2, 11, 'planned', UTC_TIMESTAMP(6))",
        [MIGRATION_0002_DIGEST, GENERATION],
      );

      // Hold advisory lock from contender and verify concurrent owner refusal.
      const lockName = `gb.migrate:${crypto.createHash("sha256").update(db, "ascii").digest("hex").slice(0, 48)}`;
      const held = await contender.execute("SELECT GET_LOCK(?, 0) AS ok", [lockName]);
      assert.equal(String(held.rows[0]?.ok), "1");
      await assert.rejects(
        () =>
          runMigrations(session, {
            database: db,
            generation: GENERATION,
            mode: "apply",
            targetVersion: 2,
          }),
        (err: unknown) =>
          err instanceof MigrationFencedError && err.code === "MIGRATION_ALREADY_OWNED",
      );
      await contender.execute("SELECT RELEASE_LOCK(?)", [lockName]);

      const apply = () =>
        runMigrations(session, {
          database: db,
          generation: GENERATION,
          mode: "apply",
          targetVersion: 2,
        });
      await assert.rejects(apply, { code: "ISOLATION_REQUIRED" });
      await contender.close();
      await session.executeStatic("ALTER TABLE assets DROP FOREIGN KEY fk_asset_board");
      await assert.rejects(apply, { code: "CATALOG_MISMATCH" });
      await session.executeStatic(
        "ALTER TABLE assets ADD CONSTRAINT fk_asset_board FOREIGN KEY (guild_id,board_id) REFERENCES boards (guild_id,board_id)",
      );
      // Retry reconciles the unjournaled step 3, increments owner_epoch to 4, and completes activation.
      const resumed = await runMigrations(session, {
        database: db,
        generation: GENERATION,
        mode: "apply",
        targetVersion: 2,
      });
      assert.equal(resumed.status, "applied");
      assert.equal(resumed.resumedUnjournaledStep, true);
      assert.equal(resumed.ownerEpoch, "4");
      assert.equal(resumed.completedSteps, 11);

      // A verified retry has no remaining DDL to commit an open transaction.
      await session.executeStatic(
        "UPDATE schema_migrations SET phase='verified' WHERE migration_id=2",
      );
      const persistedJournal = () =>
        runNativeSql(
          fixture,
          "SELECT phase, owner_epoch FROM schema_migrations WHERE migration_id=2",
          db,
        );
      await session.executeStatic("START TRANSACTION");
      try {
        assert.equal(
          String((await session.execute("SELECT @@session.autocommit AS ac")).rows[0]?.ac),
          "1",
        );
        await assert.rejects(apply, { code: "PREFLIGHT_FAILED" });
      } finally {
        await session.executeStatic("ROLLBACK");
      }
      assert.equal(persistedJournal(), "verified\t4");
      const reader = await openDatabaseConnection({
        mode: "socket",
        socketPath: fixture.socket,
        database: db,
        user: fixture.user,
      });
      try {
        await reader.executeStatic("SET SESSION TRANSACTION ISOLATION LEVEL READ UNCOMMITTED");
        await session.executeStatic("START TRANSACTION");
        try {
          await session.executeStatic(
            "UPDATE schema_migrations SET phase='activated' WHERE migration_id=2",
          );
          const dirty = await reader.execute(
            "SELECT phase FROM schema_migrations WHERE migration_id=2",
          );
          assert.equal(dirty.rows[0]?.phase, "activated");
          const pending = await verifyStorageAdmission(reader, request(db, 2));
          assert.equal(pending.status, "isolated");
          assert.equal(pending.reason, "MIGRATION_INCOMPLETE");
        } finally {
          await session.executeStatic("ROLLBACK");
        }
      } finally {
        await reader.close();
      }
      assert.equal(persistedJournal(), "verified\t4");
      assert.equal((await apply()).status, "applied");
      assert.equal(persistedJournal(), "activated\t5");

      // Drop a FK to induce catalog drift and verify both verify and apply fence cleanly.
      await session.executeStatic("ALTER TABLE assets DROP FOREIGN KEY fk_asset_board");
      await assert.rejects(
        () =>
          runMigrations(session, {
            database: db,
            generation: GENERATION,
            mode: "verify",
            targetVersion: 2,
          }),
        (err: unknown) => err instanceof MigrationFencedError && err.code === "CATALOG_MISMATCH",
      );
      await assert.rejects(
        () =>
          runMigrations(session, {
            database: db,
            generation: GENERATION,
            mode: "apply",
            targetVersion: 2,
          }),
        (err: unknown) => err instanceof MigrationFencedError && err.code === "CATALOG_MISMATCH",
      );
    } finally {
      await contender.close();
      await session.close();
    }
  } finally {
    runNativeSql(fixture, `DROP DATABASE ${db}`);
  }
});

test("nonempty v1 upgrade preserves receipts assets and outbox dispositions", async () => {
  const fixture = requireFixtureEnv();
  const db = createFresh0001Database(fixture);
  try {
    const session = await openDatabaseConnection({
      mode: "socket",
      socketPath: fixture.socket,
      database: db,
      user: fixture.user,
    });
    try {
      const scope = ["1", Buffer.alloc(16, 1), Buffer.alloc(16, 2)] as const;
      await session.execute("INSERT INTO guilds VALUES (?,?)", ["1", "active"]);
      await session.execute(
        "INSERT INTO boards (guild_id,board_id,name,lifecycle,active_revision,policy_generation,state_codec,canonical_state) VALUES (?,?,?,?,?,?,?,?)",
        ["1", scope[1], "board", "initializing", 0n, 1n, 1, Buffer.from("state")],
      );
      await session.execute(
        "INSERT INTO lineages (guild_id,board_id,lineage_id,origin,initial_revision) VALUES (?,?,?,?,?)",
        [...scope, "creation", 0n],
      );
      await session.execute("INSERT INTO assets VALUES (?,?,?,?,?,?,?)", [
        "1",
        scope[1],
        Buffer.alloc(16, 3),
        "image/png",
        Buffer.alloc(32),
        1024n,
        Buffer.alloc(16, 4),
      ]);
      for (const [rev, state] of [
        [1, "pending"],
        [2, "delivered"],
      ] as const) {
        const op = Buffer.alloc(16, rev);
        await session.execute("INSERT INTO receipts VALUES (?,?,?,?,?,?,?,?,?,?,?)", [
          ...scope,
          "8",
          op,
          rev,
          1,
          1,
          Buffer.alloc(32),
          1,
          Buffer.from("receipt"),
        ]);
        await session.execute("INSERT INTO accepted_events VALUES (?,?,?,?,?,?,?,?,?)", [
          ...scope,
          rev,
          "8",
          op,
          1,
          "edit",
          Buffer.from("payload"),
        ]);
        await session.execute("INSERT INTO outbox VALUES (?,?,?,?,?)", [...scope, rev, state]);
      }
      const snapshot = async () =>
        Promise.all(
          [
            "SELECT * FROM receipts ORDER BY revision",
            "SELECT * FROM assets",
            "SELECT * FROM outbox ORDER BY revision",
          ].map((sql) => session.execute(sql, [])),
        );
      const original = await snapshot();
      await assert.rejects(
        runMigrations(session, {
          database: db,
          generation: GENERATION,
          mode: "apply",
          targetVersion: 2,
        }),
        { code: "BACKFILL_REQUIRED" },
      );
      assert.deepEqual(await snapshot(), original);
      assert.equal((await verifyStorageAdmission(session, request(db, 1))).status, "ready");
    } finally {
      await session.close();
    }
  } finally {
    runNativeSql(fixture, `DROP DATABASE ${db}`);
  }
});
