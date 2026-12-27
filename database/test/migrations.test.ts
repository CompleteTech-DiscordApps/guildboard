import { execFileSync, spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  DatabaseTransportError,
  defaultMigrationsDir,
  fingerprintShowCreateTable,
  loadMigrations,
  MARIADB_ENGINE_VERSION,
  MAX_UINT64,
  MIGRATION_0001_BINARY_SET,
  MIGRATION_0001_CATALOG_MANIFEST,
  MIGRATION_0001_DIGEST,
  MIGRATION_0001_TABLES,
  MIGRATION_0002_BINARY_SET,
  MIGRATION_0002_DIGEST,
  MIGRATION_0002_STEP_POSTCONDITIONS,
  MigrationFencedError,
  MYSQL_ENGINE_VERSION,
  parseCliArgs,
  runCli,
  runMigrations,
  type ExecuteResult,
  type SqlExecutor,
  type SqlParameter,
} from "../src/index.js";

const catalogs = JSON.parse(
  fs.readFileSync(
    new URL("../../../tests/verification/fixtures/t5-show-create.json", import.meta.url),
    "utf8",
  ),
) as Record<string, Record<1 | 2, Record<string, string>>>;
const GEN = "a".repeat(32);

interface SimulatedColumn {
  dataType: string;
  nullable: boolean;
  columnType: string;
}

interface SimulatedIndex {
  columns: string[];
  unique: boolean;
}

interface SimulatedFk {
  columns: string[];
  referencedTable: string;
  referencedColumns: string[];
}

interface SimulatedJournalRow {
  migration_id: number;
  source_version: number;
  target_version: number;
  migration_digest: string;
  storage_generation: string;
  compatible_binary_set: string | Buffer;
  owner_epoch: string;
  completed_steps: number;
  total_steps: number;
  phase: string;
}

/**
 * Stateful in-memory SQL catalog & journal simulator that faithfully executes the real
 * runMigrations() SQL statements and allows deterministic fault injection at every step.
 */
class SimulatedDatabase implements SqlExecutor {
  readonly engineVersion: string;
  readonly database = "guildboard_sim";
  lockHeld = false;
  failFenceAtStep: number | null = null;
  extraTriggers = 0;
  readonly ddlLog: string[] = [];
  readonly writeLog: string[] = [];

  readonly tables = new Set<string>(MIGRATION_0001_TABLES);
  readonly columns = new Map<string, Map<string, SimulatedColumn>>();
  readonly indexes = new Map<string, Map<string, SimulatedIndex>>();
  readonly foreignKeys = new Map<string, Map<string, SimulatedFk>>();
  readonly checkConstraints = new Map<string, Set<string>>();
  readonly definitions = new Map<string, string>();
  clients = 1;
  serverStatus: number | undefined = 2;
  populated = "";

  installation0001 = {
    migration_id: 1,
    source_version: 0,
    target_version: 1,
    migration_digest: MIGRATION_0001_DIGEST,
    storage_generation: GEN.toUpperCase(),
    compatible_binary_set: MIGRATION_0001_BINARY_SET,
    owner_epoch: "1",
    completed_steps: 20,
    phase: "activated",
  };

  readonly migrations = new Map<number, SimulatedJournalRow>();
  private readonly loaded = loadMigrations();

  constructor(engineVersion: string = MYSQL_ENGINE_VERSION) {
    this.engineVersion = engineVersion;
    for (const [name, ddl] of Object.entries(catalogs[engineVersion]![1]))
      this.definitions.set(name, ddl);
    // Seed outbox.delivery_state from 0001 so pre-step-11 checks see the original ENUM.
    this.columns.set(
      "outbox",
      new Map([
        [
          "delivery_state",
          { dataType: "enum", nullable: false, columnType: "enum('pending','delivered')" },
        ],
      ]),
    );
  }

  /** Apply step k (1-indexed) of migration 0002 directly to the simulated catalog. */
  applyCatalogStep(stepNumber: number): void {
    const post = MIGRATION_0002_STEP_POSTCONDITIONS[stepNumber - 1]!;
    this.definitions.set(post.targetTable, catalogs[this.engineVersion]![2][post.targetTable]!);
    if (post.createsTable) {
      this.tables.add(post.targetTable);
    }
    let cols = this.columns.get(post.targetTable);
    if (!cols) {
      cols = new Map();
      this.columns.set(post.targetTable, cols);
    }
    for (const col of post.columns) {
      cols.set(col.name, {
        dataType: col.dataType,
        nullable: col.nullable,
        columnType:
          col.columnTypeContains !== undefined
            ? `${col.dataType}(${col.columnTypeContains})`
            : col.dataType,
      });
    }
    let idxs = this.indexes.get(post.targetTable);
    if (!idxs) {
      idxs = new Map();
      this.indexes.set(post.targetTable, idxs);
    }
    for (const idx of post.indexes) {
      idxs.set(idx.name, { columns: [...idx.columns], unique: idx.unique });
    }
    let fks = this.foreignKeys.get(post.targetTable);
    if (!fks) {
      fks = new Map();
      this.foreignKeys.set(post.targetTable, fks);
    }
    for (const fk of post.foreignKeys) {
      fks.set(fk.name, {
        columns: [...fk.columns],
        referencedTable: fk.referencedTable,
        referencedColumns: [...fk.referencedColumns],
      });
    }
    let cks = this.checkConstraints.get(post.targetTable);
    if (!cks) {
      cks = new Set();
      this.checkConstraints.set(post.targetTable, cks);
    }
    for (const ck of post.checkConstraints) {
      cks.add(ck.name);
    }
  }

  async executeStatic(sql: string): Promise<ExecuteResult> {
    if (sql === "DO 0") {
      const status = this.serverStatus === undefined ? {} : { serverStatus: this.serverStatus };
      return { rows: [], affectedRows: 0, ...status };
    }
    if (
      sql.startsWith("SET NAMES") ||
      sql.startsWith("SET SESSION") ||
      sql === "START TRANSACTION" ||
      sql === "COMMIT" ||
      sql === "ROLLBACK"
    ) {
      return { rows: [], affectedRows: 0 };
    }
    if (sql === "SHOW GLOBAL STATUS LIKE 'Threads_connected'")
      return { rows: [{ Value: String(this.clients) }], affectedRows: 0 };
    const showMatch = /^SHOW CREATE TABLE `([a-z_]+)`$/.exec(sql);
    if (showMatch && showMatch[1]) {
      const table = showMatch[1];
      if (!this.tables.has(table)) {
        throw new Error(`table ${table} does not exist`);
      }
      return {
        rows: [{ Table: table, "Create Table": this.definitions.get(table) }],
        affectedRows: 0,
      };
    }
    const m2 = this.loaded[1]!;
    const idx = m2.statements.indexOf(sql);
    if (idx !== -1) {
      this.ddlLog.push(sql);
      this.writeLog.push(`DDL:${idx + 1}`);
      this.applyCatalogStep(idx + 1);
      return { rows: [], affectedRows: 0 };
    }
    throw new Error(`unexpected executeStatic SQL: ${sql}`);
  }

  async execute(sql: string, params: readonly SqlParameter[] = []): Promise<ExecuteResult> {
    if (sql.includes("@@global.skip_networking"))
      return { rows: [{ private_only: 1, read_only: 1 }], affectedRows: 0 };
    if (sql.startsWith("SELECT 1 AS present FROM \`"))
      return {
        rows: this.populated && sql.includes(this.populated) ? [{ present: 1 }] : [],
        affectedRows: 0,
      };
    if (sql.includes("@@session.autocommit")) {
      return {
        rows: [{ engine_version: this.engineVersion, current_db: this.database, autocommit: "1" }],
        affectedRows: 0,
      };
    }
    if (sql.startsWith("SELECT GET_LOCK(")) {
      if (this.lockHeld) {
        return { rows: [{ lock_acquired: "0" }], affectedRows: 0 };
      }
      this.lockHeld = true;
      return { rows: [{ lock_acquired: "1" }], affectedRows: 0 };
    }
    if (sql.startsWith("SELECT RELEASE_LOCK(")) {
      this.lockHeld = false;
      return { rows: [{ released: "1" }], affectedRows: 0 };
    }
    if (sql.includes("FROM information_schema.TABLES")) {
      return {
        rows: [...this.tables].map((name) => ({ table_name: name, table_type: "BASE TABLE" })),
        affectedRows: 0,
      };
    }
    if (sql.includes("FROM information_schema.TRIGGERS")) {
      return {
        rows: this.extraTriggers > 0 ? [{ present: 1 }] : [],
        affectedRows: 0,
      };
    }
    if (
      sql.includes("FROM information_schema.EVENTS") ||
      sql.includes("FROM information_schema.ROUTINES")
    ) {
      return { rows: [], affectedRows: 0 };
    }
    if (sql.includes("FROM information_schema.COLUMNS")) {
      const rows: Record<string, unknown>[] = [];
      for (const [table, cols] of this.columns) {
        for (const [name, meta] of cols) {
          rows.push({
            table_name: table,
            column_name: name,
            data_type: meta.dataType,
            is_nullable: meta.nullable ? "YES" : "NO",
            column_type: meta.columnType,
          });
        }
      }
      return { rows, affectedRows: 0 };
    }
    if (sql.includes("FROM information_schema.STATISTICS")) {
      const rows: Record<string, unknown>[] = [];
      for (const [table, idxs] of this.indexes) {
        for (const [name, meta] of idxs) {
          meta.columns.forEach((col, seq) => {
            rows.push({
              table_name: table,
              index_name: name,
              column_name: col,
              non_unique: meta.unique ? "0" : "1",
              seq_in_index: seq + 1,
            });
          });
        }
      }
      return { rows, affectedRows: 0 };
    }
    if (sql.includes("FROM information_schema.KEY_COLUMN_USAGE")) {
      const rows: Record<string, unknown>[] = [];
      for (const [table, fks] of this.foreignKeys) {
        for (const [name, meta] of fks) {
          meta.columns.forEach((col, pos) => {
            rows.push({
              table_name: table,
              constraint_name: name,
              column_name: col,
              referenced_table_name: meta.referencedTable,
              referenced_column_name: meta.referencedColumns[pos],
              ordinal_position: pos + 1,
            });
          });
        }
      }
      return { rows, affectedRows: 0 };
    }
    if (sql.includes("FROM information_schema.TABLE_CONSTRAINTS")) {
      const rows: Record<string, unknown>[] = [];
      for (const [table, cks] of this.checkConstraints) {
        for (const name of cks) {
          rows.push({ table_name: table, constraint_name: name });
        }
      }
      return { rows, affectedRows: 0 };
    }
    if (sql.includes("FROM schema_installation")) {
      return { rows: [this.installation0001], affectedRows: 0 };
    }
    if (sql === "SELECT migration_id FROM schema_migrations LIMIT 1") {
      if (!this.tables.has("schema_migrations"))
        throw Object.assign(new Error("absent"), { code: "ER_NO_SUCH_TABLE" });
      return { rows: [], affectedRows: 0 };
    }
    if (sql.includes("FROM schema_migrations ORDER BY")) {
      const rows = [...this.migrations.values()].sort((a, b) => a.migration_id - b.migration_id);
      return { rows: rows as unknown as Record<string, unknown>[], affectedRows: 0 };
    }
    if (sql.startsWith("INSERT INTO schema_migrations")) {
      this.writeLog.push(`INSERT:${String(params[0])}`);
      const row: SimulatedJournalRow = {
        migration_id: Number(params[0]),
        source_version: Number(params[1]),
        target_version: Number(params[2]),
        migration_digest: String(params[3]).toUpperCase(),
        storage_generation: String(params[4]).toUpperCase(),
        compatible_binary_set: String(params[5]),
        owner_epoch: String(params[6]),
        completed_steps: Number(params[7]),
        total_steps: Number(params[8]),
        phase: String(params[9]),
      };
      this.migrations.set(row.migration_id, row);
      return { rows: [], affectedRows: 1 };
    }
    if (sql.startsWith("UPDATE schema_migrations SET owner_epoch = ?")) {
      const nextEpoch = String(params[0]);
      const id = Number(params[1]);
      const expectedEpoch = String(params[2]);
      const row = this.migrations.get(id);
      if (!row || row.owner_epoch !== expectedEpoch) {
        return { rows: [], affectedRows: 0 };
      }
      this.writeLog.push(`EPOCH:${nextEpoch}`);
      row.owner_epoch = nextEpoch;
      return { rows: [], affectedRows: 1 };
    }
    if (sql.startsWith("UPDATE schema_migrations SET completed_steps = ?")) {
      const step = Number(params[0]);
      const id = Number(params[1]);
      const expectedEpoch = String(params[2]);
      if (this.failFenceAtStep === step) {
        return { rows: [], affectedRows: 0 };
      }
      const row = this.migrations.get(id);
      if (!row || row.owner_epoch !== expectedEpoch) {
        return { rows: [], affectedRows: 0 };
      }
      this.writeLog.push(`STEP:${step}`);
      row.completed_steps = step;
      return { rows: [], affectedRows: 1 };
    }
    if (sql.startsWith("UPDATE schema_migrations SET phase = ?")) {
      const nextPhase = String(params[0]);
      const id = Number(params[1]);
      const expectedEpoch = String(params[2]);
      const expectedSteps = Number(params[3]);
      const row = this.migrations.get(id);
      if (!row || row.owner_epoch !== expectedEpoch || row.completed_steps !== expectedSteps) {
        return { rows: [], affectedRows: 0 };
      }
      this.writeLog.push(`PHASE:${nextPhase}`);
      row.phase = nextPhase;
      return { rows: [], affectedRows: 1 };
    }
    if (sql.startsWith("SELECT phase, completed_steps FROM schema_migrations")) {
      const id = Number(params[0]);
      const row = this.migrations.get(id);
      return {
        rows: row ? [{ phase: row.phase, completed_steps: row.completed_steps }] : [],
        affectedRows: 0,
      };
    }
    throw new Error(`unexpected execute SQL: ${sql}`);
  }

  async close(): Promise<void> {}
}

test("migration 0001 digest and catalog manifests match database/verify_initial_schema.py exactly", () => {
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
  const pySource = fs.readFileSync(
    path.join(repoRoot, "database/verify_initial_schema.py"),
    "utf8",
  );
  assert.ok(pySource.includes(`SOURCE_DIGEST = "${MIGRATION_0001_DIGEST}"`));
  for (const engine of [MYSQL_ENGINE_VERSION, MARIADB_ENGINE_VERSION]) {
    const manifest = MIGRATION_0001_CATALOG_MANIFEST[engine]!;
    assert.equal(manifest.length, 20);
    for (const hash of manifest) {
      assert.ok(pySource.includes(`"${hash}"`), `missing ${engine} hash ${hash}`);
    }
  }

  const loaded = loadMigrations(defaultMigrationsDir());
  assert.equal(loaded.length, 2);
  assert.equal(loaded[0]?.definition.digest, MIGRATION_0001_DIGEST);
  assert.equal(loaded[0]?.statements.length, 20);
  assert.equal(loaded[1]?.definition.digest, MIGRATION_0002_DIGEST);
  assert.equal(loaded[1]?.statements.length, 11);
});

test("fingerprintShowCreateTable normalizes CONSTRAINT order identically to verify_initial_schema.py", () => {
  const createA = [
    "CREATE TABLE `t` (",
    "  `a` int NOT NULL,",
    "  PRIMARY KEY (`a`),",
    "  CONSTRAINT `fk_b` FOREIGN KEY (`a`) REFERENCES `b` (`a`),",
    "  CONSTRAINT `ck_a` CHECK ((`a` > 0))",
    ") ENGINE=InnoDB",
  ].join("\n");
  const createB = [
    "CREATE TABLE `t` (",
    "  `a` int NOT NULL,",
    "  PRIMARY KEY (`a`),",
    "  CONSTRAINT `ck_a` CHECK ((`a` > 0)),",
    "  CONSTRAINT `fk_b` FOREIGN KEY (`a`) REFERENCES `b` (`a`)",
    ") ENGINE=InnoDB",
  ].join("\n");
  assert.equal(fingerprintShowCreateTable("t", createA), fingerprintShowCreateTable("t", createB));
});

for (const invalid of [{}, { mode: "verfiy" }]) {
  test(`runner rejects invalid mode ${JSON.stringify(invalid)} before session setup`, async (t) => {
    const sim = new SimulatedDatabase(MYSQL_ENGINE_VERSION);
    const query = t.mock.method(sim, "execute");
    const statement = t.mock.method(sim, "executeStatic");
    const options = {
      database: sim.database,
      generation: GEN,
      targetVersion: 2,
      ...invalid,
    } as const;
    // @ts-expect-error JavaScript callers can omit or mistype mode.
    await assert.rejects(runMigrations(sim, options), { code: "INVALID_MODE" });
    assert.deepEqual(sim.writeLog, []);
    assert.equal(query.mock.callCount(), 0);
    assert.equal(statement.mock.callCount(), 0);
  });
}

test("0001 epoch drift fences retry and verification before writes", async () => {
  const sim = new SimulatedDatabase(MYSQL_ENGINE_VERSION);
  const run = (mode: "apply" | "verify") =>
    runMigrations(sim, { database: sim.database, generation: GEN, mode, targetVersion: 2 });
  sim.installation0001.owner_epoch = "9007199254740992";
  sim.failFenceAtStep = 2;
  await assert.rejects(run("apply"), { code: "OWNER_FENCE_LOST" });
  sim.failFenceAtStep = null;
  const copy = sim.migrations.get(1)!;
  assert.equal(copy.owner_epoch, sim.installation0001.owner_epoch);
  for (const mode of ["apply", "verify"] as const) {
    copy.owner_epoch = "9007199254740993";
    const writes = sim.writeLog.length;
    await assert.rejects(run(mode), { code: "JOURNAL_BOOTSTRAP_MISMATCH" });
    assert.equal(sim.writeLog.length, writes);
    copy.owner_epoch = sim.installation0001.owner_epoch;
    assert.equal((await run(mode)).status, mode === "apply" ? "applied" : "verified");
  }
});

test("clean 0002 upgrade bootstraps row 1 from verified 0001, preserves schema_installation, and retries idempotently", async () => {
  const sim = new SimulatedDatabase(MYSQL_ENGINE_VERSION);
  // Start right after step 1 created schema_migrations (empty) to test bootstrap + full upgrade
  sim.applyCatalogStep(1);

  // Verify mode must refuse with zero writes before activation.
  await assert.rejects(
    () =>
      runMigrations(sim, {
        database: sim.database,
        generation: GEN,
        mode: "verify",
        targetVersion: 2,
      }),
    (err: unknown) => err instanceof MigrationFencedError && err.code === "MIGRATION_NOT_ACTIVATED",
  );
  assert.equal(sim.writeLog.length, 0);

  // Apply mode bootstraps migration 1, applies remaining steps 2..11, and activates.
  const applied = await runMigrations(sim, {
    database: sim.database,
    generation: GEN,
    mode: "apply",
    targetVersion: 2,
  });
  assert.equal(applied.status, "applied");
  assert.equal(applied.completedSteps, 11);
  assert.equal(applied.ownerEpoch, "1");
  assert.equal(applied.resumedUnjournaledStep, true);

  // schema_installation for 0001 remains untouched.
  assert.equal(sim.installation0001.migration_digest, MIGRATION_0001_DIGEST);
  assert.equal(sim.installation0001.phase, "activated");
  assert.equal(sim.installation0001.completed_steps, 20);

  // schema_migrations holds both bootstrapped 0001 and activated 0002.
  const row1 = sim.migrations.get(1)!;
  assert.equal(row1.migration_digest, MIGRATION_0001_DIGEST);
  assert.equal(row1.phase, "activated");
  assert.equal(row1.completed_steps, 20);
  const row2 = sim.migrations.get(2)!;
  assert.equal(row2.migration_digest, MIGRATION_0002_DIGEST);
  assert.equal(row2.phase, "activated");
  assert.equal(row2.completed_steps, 11);

  // Idempotent retry in both apply and verify modes performs zero writes.
  const writesBefore = sim.writeLog.length;
  const noopApply = await runMigrations(sim, {
    database: sim.database,
    generation: GEN,
    mode: "apply",
    targetVersion: 2,
  });
  assert.equal(noopApply.status, "already_activated");
  const verified = await runMigrations(sim, {
    database: sim.database,
    generation: GEN,
    mode: "verify",
    targetVersion: 2,
  });
  assert.equal(verified.status, "verified");
  assert.equal(sim.writeLog.length, writesBefore);
});

test("interruption between DDL and progress recording reconciles exactly one unjournaled step across every boundary", async () => {
  for (let recorded = 1; recorded <= 10; recorded++) {
    const sim = new SimulatedDatabase(MARIADB_ENGINE_VERSION);
    for (let s = 1; s <= recorded + 1; s++) {
      sim.applyCatalogStep(s);
    }
    sim.migrations.set(1, {
      migration_id: 1,
      source_version: 0,
      target_version: 1,
      migration_digest: MIGRATION_0001_DIGEST,
      storage_generation: GEN.toUpperCase(),
      compatible_binary_set: MIGRATION_0001_BINARY_SET,
      owner_epoch: "1",
      completed_steps: 20,
      total_steps: 20,
      phase: "activated",
    });
    sim.migrations.set(2, {
      migration_id: 2,
      source_version: 1,
      target_version: 2,
      migration_digest: MIGRATION_0002_DIGEST,
      storage_generation: GEN.toUpperCase(),
      compatible_binary_set: MIGRATION_0002_BINARY_SET,
      owner_epoch: "4",
      completed_steps: recorded,
      total_steps: 11,
      phase: "planned",
    });

    const res = await runMigrations(sim, {
      database: sim.database,
      generation: GEN,
      mode: "apply",
      targetVersion: 2,
    });
    assert.equal(res.status, "applied", `boundary ${recorded}`);
    assert.equal(res.resumedUnjournaledStep, true, `boundary ${recorded}`);
    assert.equal(res.ownerEpoch, "5", `boundary ${recorded}`);
    assert.equal(res.completedSteps, 11, `boundary ${recorded}`);
    // The unjournaled step (recorded + 1) must NOT be re-executed.
    assert.equal(sim.ddlLog.length, 11 - (recorded + 1), `boundary ${recorded}`);
  }
});

test("runner fails closed without progress on concurrent owners, lost epoch fence, exhausted epoch, digest mismatch, and catalog drift", async () => {
  // 1. Concurrent owner lock held -> zero writes
  const locked = new SimulatedDatabase();
  locked.lockHeld = true;
  locked.applyCatalogStep(1);
  await assert.rejects(
    () =>
      runMigrations(locked, {
        database: locked.database,
        generation: GEN,
        mode: "apply",
        targetVersion: 2,
      }),
    (err: unknown) => err instanceof MigrationFencedError && err.code === "MIGRATION_ALREADY_OWNED",
  );
  assert.equal(locked.writeLog.length, 0);

  // 2. Lost owner_epoch fence mid-run
  const lostFence = new SimulatedDatabase();
  lostFence.applyCatalogStep(1);
  lostFence.failFenceAtStep = 3;
  await assert.rejects(
    () =>
      runMigrations(lostFence, {
        database: lostFence.database,
        generation: GEN,
        mode: "apply",
        targetVersion: 2,
      }),
    (err: unknown) => err instanceof MigrationFencedError && err.code === "OWNER_FENCE_LOST",
  );

  // 3. Exhausted owner_epoch (2^64 - 1) -> zero writes
  const exhausted = new SimulatedDatabase();
  exhausted.applyCatalogStep(1);
  exhausted.migrations.set(1, {
    migration_id: 1,
    source_version: 0,
    target_version: 1,
    migration_digest: MIGRATION_0001_DIGEST,
    storage_generation: GEN.toUpperCase(),
    compatible_binary_set: MIGRATION_0001_BINARY_SET,
    owner_epoch: "1",
    completed_steps: 20,
    total_steps: 20,
    phase: "activated",
  });
  exhausted.migrations.set(2, {
    migration_id: 2,
    source_version: 1,
    target_version: 2,
    migration_digest: MIGRATION_0002_DIGEST,
    storage_generation: GEN.toUpperCase(),
    compatible_binary_set: MIGRATION_0002_BINARY_SET,
    owner_epoch: MAX_UINT64.toString(10),
    completed_steps: 1,
    total_steps: 11,
    phase: "planned",
  });
  await assert.rejects(
    () =>
      runMigrations(exhausted, {
        database: exhausted.database,
        generation: GEN,
        mode: "apply",
        targetVersion: 2,
      }),
    (err: unknown) => err instanceof Error && "code" in err && err.code === "UINT64_EXHAUSTED",
  );
  assert.equal(exhausted.writeLog.length, 0);

  // 4. Digest mismatch in journal -> zero writes
  const badDigest = new SimulatedDatabase();
  badDigest.applyCatalogStep(1);
  badDigest.migrations.set(1, {
    migration_id: 1,
    source_version: 0,
    target_version: 1,
    migration_digest: MIGRATION_0001_DIGEST,
    storage_generation: GEN.toUpperCase(),
    compatible_binary_set: MIGRATION_0001_BINARY_SET,
    owner_epoch: "1",
    completed_steps: 20,
    total_steps: 20,
    phase: "activated",
  });
  badDigest.migrations.set(2, {
    migration_id: 2,
    source_version: 1,
    target_version: 2,
    migration_digest: "00".repeat(32),
    storage_generation: GEN.toUpperCase(),
    compatible_binary_set: MIGRATION_0002_BINARY_SET,
    owner_epoch: "1",
    completed_steps: 1,
    total_steps: 11,
    phase: "planned",
  });
  await assert.rejects(
    () =>
      runMigrations(badDigest, {
        database: badDigest.database,
        generation: GEN,
        mode: "apply",
        targetVersion: 2,
      }),
    (err: unknown) =>
      err instanceof MigrationFencedError && err.code === "MIGRATION_IDENTITY_MISMATCH",
  );
  assert.equal(badDigest.writeLog.length, 0);

  // 5. Partial DDL (2 steps ahead of journal, or dropped FK, or extra table, or unexpected trigger)
  const twoAhead = new SimulatedDatabase();
  twoAhead.applyCatalogStep(1);
  twoAhead.applyCatalogStep(2);
  twoAhead.applyCatalogStep(3);
  twoAhead.migrations.set(1, {
    migration_id: 1,
    source_version: 0,
    target_version: 1,
    migration_digest: MIGRATION_0001_DIGEST,
    storage_generation: GEN.toUpperCase(),
    compatible_binary_set: MIGRATION_0001_BINARY_SET,
    owner_epoch: "1",
    completed_steps: 20,
    total_steps: 20,
    phase: "activated",
  });
  twoAhead.migrations.set(2, {
    migration_id: 2,
    source_version: 1,
    target_version: 2,
    migration_digest: MIGRATION_0002_DIGEST,
    storage_generation: GEN.toUpperCase(),
    compatible_binary_set: MIGRATION_0002_BINARY_SET,
    owner_epoch: "1",
    completed_steps: 1,
    total_steps: 11,
    phase: "planned",
  });
  await assert.rejects(
    () =>
      runMigrations(twoAhead, {
        database: twoAhead.database,
        generation: GEN,
        mode: "apply",
        targetVersion: 2,
      }),
    (err: unknown) => err instanceof MigrationFencedError && err.code === "CATALOG_MISMATCH",
  );
  assert.equal(twoAhead.writeLog.length, 0);

  // 6. Dropped FK on an activated 0002 catalog -> verify & apply both fence
  const drifted = new SimulatedDatabase();
  drifted.applyCatalogStep(1);
  await runMigrations(drifted, {
    database: drifted.database,
    generation: GEN,
    mode: "apply",
    targetVersion: 2,
  });
  drifted.foreignKeys.get("upload_reservations")?.delete("fk_reservation_capacity");
  await assert.rejects(
    () =>
      runMigrations(drifted, {
        database: drifted.database,
        generation: GEN,
        mode: "verify",
        targetVersion: 2,
      }),
    (err: unknown) => err instanceof MigrationFencedError && err.code === "CATALOG_MISMATCH",
  );

  // 7. Unexpected trigger fences execution
  const withTrigger = new SimulatedDatabase();
  withTrigger.applyCatalogStep(1);
  withTrigger.extraTriggers = 1;
  await assert.rejects(
    () =>
      runMigrations(withTrigger, {
        database: withTrigger.database,
        generation: GEN,
        mode: "apply",
        targetVersion: 2,
      }),
    (err: unknown) =>
      err instanceof MigrationFencedError && err.code === "UNEXPECTED_CATALOG_OBJECT",
  );
});

test("migration preflight fences dirty reads before taking ownership", async () => {
  const sim = new SimulatedDatabase();
  const executeStatic = sim.executeStatic.bind(sim);
  sim.executeStatic = async (sql) => {
    if (sql === "SET SESSION TRANSACTION ISOLATION LEVEL REPEATABLE READ")
      throw new Error("setting rejected");
    return executeStatic(sql);
  };
  for (const mode of ["apply", "verify"] as const) {
    await assert.rejects(
      runMigrations(sim, { database: sim.database, generation: GEN, mode, targetVersion: 2 }),
      { code: "PREFLIGHT_FAILED" },
    );
    assert.deepEqual(sim.writeLog, []);
  }
});

test("verified retry requires idle autocommit status before any writes", async () => {
  const sim = new SimulatedDatabase();
  const apply = () =>
    runMigrations(sim, {
      database: sim.database,
      generation: GEN,
      mode: "apply",
      targetVersion: 2,
    });
  await apply();
  const row = sim.migrations.get(2)!;
  row.phase = "verified";
  const before = { ...row };
  sim.writeLog.length = 0;
  for (const status of [3, 0x2003, 0, undefined]) {
    sim.serverStatus = status;
    await assert.rejects(apply, { code: "PREFLIGHT_FAILED" });
    assert.deepEqual(row, before);
    assert.deepEqual(sim.writeLog, []);
  }
  sim.serverStatus = 2;
  assert.equal((await apply()).status, "applied");
});

test("offline and empty requirements protect fresh installs and retries", async () => {
  const sim = new SimulatedDatabase();
  const apply = () =>
    runMigrations(sim, {
      database: sim.database,
      generation: GEN,
      mode: "apply",
      targetVersion: 2,
    });
  sim.clients = 2;
  await assert.rejects(apply, { code: "ISOLATION_REQUIRED" });
  sim.clients = 1;
  sim.populated = "assets";
  await assert.rejects(apply, { code: "BACKFILL_REQUIRED" });
  sim.applyCatalogStep(1);
  await assert.rejects(apply, { code: "BACKFILL_REQUIRED" });
  assert.deepEqual(sim.writeLog, []);
  sim.populated = "";
  await apply();
  const row = sim.migrations.get(2)!;
  row.phase = "verified";
  sim.populated = "receipts";
  await assert.rejects(apply, { code: "BACKFILL_REQUIRED" });
  assert.equal(row.phase, "verified");
});

test("complete catalog and journal are mandatory on recovery and activation", async () => {
  for (const engine of [MYSQL_ENGINE_VERSION, MARIADB_ENGINE_VERSION]) {
    const sim = new SimulatedDatabase(engine);
    const run = (mode: "apply" | "verify") =>
      runMigrations(sim, { database: sim.database, generation: GEN, mode, targetVersion: 2 });
    sim.applyCatalogStep(1);
    const original = sim.definitions.get("assets")!;
    sim.definitions.set("assets", original.replace("fk_asset_board", "wrong"));
    await assert.rejects(run("apply"), { code: "CATALOG_MISMATCH" });
    assert.deepEqual(sim.writeLog, []);
    sim.definitions.set("assets", original);
    sim.failFenceAtStep = 2;
    await assert.rejects(run("apply"), { code: "OWNER_FENCE_LOST" });
    sim.failFenceAtStep = null;
    sim.definitions.set("assets", original.replace("varbinary(64)", "varbinary(63)"));
    const writes = sim.writeLog.length;
    await assert.rejects(run("apply"), { code: "CATALOG_MISMATCH" });
    assert.equal(sim.writeLog.length, writes);
    sim.definitions.set("assets", original);
    await run("apply");
    const ddl = sim.definitions.get("assets")!;
    for (const altered of [
      ddl.replace("unsigned", "signed"),
      ddl.replace("40000000", "50000000"),
    ]) {
      sim.definitions.set("assets", altered);
      for (const mode of ["verify", "apply"] as const)
        await assert.rejects(run(mode), { code: "CATALOG_MISMATCH" });
    }
    sim.definitions.set("assets", ddl);
    const row = sim.migrations.get(2)!;
    const binary = Buffer.from(row.compatible_binary_set);
    binary[0] = binary[0]! | 128;
    sim.migrations.set(2, { ...row, compatible_binary_set: binary });
    await assert.rejects(run("verify"), { code: "MIGRATION_IDENTITY_MISMATCH" });
    sim.migrations.set(2, row);
    sim.migrations.set(3, { ...sim.migrations.get(2)!, migration_id: 3, target_version: 3 });
    for (const mode of ["verify", "apply"] as const)
      await assert.rejects(run(mode), { code: "UNSUPPORTED_JOURNAL" });
  }
});

test("unknown CLI arguments never reach either output stream", async () => {
  for (const arg of ["mysql://example:sentinel@db.invalid/db", "--password=sentinel"]) {
    const out: string[] = [],
      err: string[] = [];
    assert.equal(
      await runCli(
        [arg],
        {},
        (line) => out.push(line),
        (line) => err.push(line),
      ),
      1,
    );
    assert.deepEqual(out, []);
    assert.deepEqual(err, ["migration fenced [INVALID_CLI_ARGS]: unrecognized CLI argument"]);
  }
});

test("parseCliArgs validates separate migration CLI arguments and rejects MYSQL_PWD or unsafe endpoints", () => {
  const fakeCa = Buffer.from(
    "-----BEGIN CERTIFICATE-----\nMIIB+TCCAWKgAwIBAgIUdummy\n-----END CERTIFICATE-----\n",
  );

  const socketCfg = parseCliArgs(
    [
      "--mode",
      "apply",
      "--transport",
      "socket",
      "--socket",
      "/tmp/gb/s.sock",
      "--database",
      "guildboard_fixture",
      "--user",
      "migrator",
      "--generation",
      GEN,
    ],
    {},
  );
  assert.equal(socketCfg.mode, "apply");
  assert.equal(socketCfg.transport.mode, "socket");
  assert.equal(socketCfg.targetVersion, 2);

  const tcpCfg = parseCliArgs(
    [
      "--mode",
      "verify",
      "--transport",
      "tcp",
      "--url-env",
      "DATABASE_URL",
      "--ca-file",
      "/etc/guildboard/db-ca.pem",
      "--generation",
      GEN,
    ],
    { DATABASE_URL: "mysql://migrator:S3ntinelCliPass@db.guildboard.internal:3306/guildboard" },
    () => fakeCa,
  );
  assert.equal(tcpCfg.mode, "verify");
  assert.equal(tcpCfg.transport.mode, "tcp");
  assert.equal(tcpCfg.database, "guildboard");

  assert.throws(
    () =>
      parseCliArgs(
        [
          "--mode",
          "verify",
          "--transport",
          "socket",
          "--socket",
          "/tmp/gb/s.sock",
          "--database",
          "guildboard_fixture",
          "--user",
          "migrator",
          "--generation",
          GEN,
        ],
        { MYSQL_PWD: "forbidden" },
      ),
    (err: unknown) => err instanceof DatabaseTransportError && err.code === "MYSQL_PWD_FORBIDDEN",
  );

  // IP literal in DATABASE_URL fails closed without leaking credentials.
  assert.throws(
    () =>
      parseCliArgs(
        [
          "--mode",
          "verify",
          "--transport",
          "tcp",
          "--url-env",
          "DATABASE_URL",
          "--ca-file",
          "/etc/guildboard/db-ca.pem",
          "--generation",
          GEN,
        ],
        { DATABASE_URL: "mysql://migrator:S3ntinelCliPass@127.0.0.1:3306/guildboard" },
        () => fakeCa,
      ),
    (err: unknown) => {
      assert.ok(err instanceof DatabaseTransportError);
      assert.ok(!err.message.includes("S3ntinelCliPass"));
      return true;
    },
  );
});

test("installed guildboard-migrate fails verification on a missing socket", (t) => {
  const consumer = fs.mkdtempSync(path.join(tmpdir(), "gb-cli-"));
  t.after(() => fs.rmSync(consumer, { recursive: true, force: true }));
  fs.writeFileSync(path.join(consumer, "package.json"), "{}");
  execFileSync(
    "npm",
    [
      "install",
      "--offline",
      "--ignore-scripts",
      "--install-links=false",
      "--no-audit",
      path.resolve(import.meta.dirname, "../.."),
    ],
    { cwd: consumer },
  );
  const bin = path.join(consumer, "node_modules/.bin/guildboard-migrate");
  assert.ok(fs.lstatSync(bin).isSymbolicLink());
  const result = spawnSync(
    bin,
    [
      "--mode",
      "verify",
      "--transport",
      "socket",
      "--socket",
      path.join(consumer, "missing.sock"),
      "--database",
      "guildboard_fixture",
      "--user",
      "migrator",
      "--generation",
      GEN,
    ],
    { cwd: consumer, encoding: "utf8", env: { PATH: process.env.PATH } },
  );
  assert.ifError(result.error);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /migration fenced \[ENOENT\]/);
  assert.equal(result.stdout, "");
});

test("runner snapshots the database lock and digest options before preflight", async (t) => {
  const sim = new SimulatedDatabase();
  const query = t.mock.method(sim, "execute");
  const options = {
    database: sim.database,
    generation: GEN,
    mode: "verify" as const,
    targetVersion: 1 as const,
    captureCatalogDigests: true,
  };
  const baseline = await runMigrations(sim, options);
  const pending = runMigrations(sim, options);
  options.database = "other";
  options.captureCatalogDigests = false;
  const result = await pending;
  const locks = query.mock.calls.filter(({ arguments: [sql] }) =>
    sql.startsWith("SELECT GET_LOCK"),
  );
  assert.equal(locks.length, 2);
  assert.deepEqual(locks[1]!.arguments[1], locks[0]!.arguments[1]);
  assert.ok(baseline.catalogDigests);
  assert.deepEqual(result.catalogDigests, baseline.catalogDigests);
});
