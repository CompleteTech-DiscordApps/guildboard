import { createHash } from "node:crypto";
import { checkedIncrementUint64, formatUint64, parseUint64 } from "./counters.js";
import type { SqlExecutor, SqlRow } from "./client.js";
import { MigrationFencedError } from "./errors.js";
import {
  loadMigrations,
  MARIADB_ENGINE_VERSION,
  MIGRATION_0001_BINARY_SET,
  MIGRATION_0001_DIGEST,
  MIGRATION_0001_TABLES,
  MIGRATION_0002_STEP_POSTCONDITIONS,
  SUPPORTED_ENGINE_VERSIONS,
  type EngineFamily,
  type LoadedMigration,
  type MigrationStepPostcondition,
} from "./migrations.js";

const SERVER_STATUS_IN_TRANS = 0x0001;
const SERVER_STATUS_AUTOCOMMIT = 0x0002;
const SERVER_STATUS_IN_TRANS_READONLY = 0x2000;
const STRICT_SQL_MODE = "STRICT_ALL_TABLES,NO_ENGINE_SUBSTITUTION";
const SAFE_TABLE_NAME = /^[a-z_]+$/;
const GENERATION_HEX = /^[0-9a-fA-F]{32}$/;

export type MigrationMode = "verify" | "apply";

export interface MigrationRunOptions {
  readonly database: string;
  readonly generation: string;
  readonly mode: MigrationMode;
  readonly targetVersion: 1 | 2;
  readonly migrationsDir?: string;
  /** @deprecated Exact engine manifests are always required. */
  readonly requireEngineCatalogManifest?: boolean;
  /** When true, capture and return normalized SHOW CREATE TABLE SHA-256 digests for all tables. */
  readonly captureCatalogDigests?: boolean;
}

export interface MigrationRunResult {
  readonly status: "verified" | "already_activated" | "applied";
  readonly engine: EngineFamily;
  readonly engineVersion: string;
  readonly targetVersion: 1 | 2;
  readonly storageGeneration: string;
  readonly compatibleBinarySet: string;
  readonly ownerEpoch: string;
  readonly completedSteps: number;
  readonly resumedUnjournaledStep: boolean;
  readonly catalogDigests?: Readonly<Record<string, string>>;
}

interface CatalogSnapshot {
  readonly tables: ReadonlySet<string>;
  readonly columns: ReadonlyMap<
    string,
    ReadonlyMap<string, { dataType: string; nullable: boolean; columnType: string }>
  >;
  readonly indexes: ReadonlyMap<
    string,
    ReadonlyMap<string, { columns: readonly string[]; unique: boolean }>
  >;
  readonly foreignKeys: ReadonlyMap<
    string,
    ReadonlyMap<
      string,
      { columns: readonly string[]; referencedTable: string; referencedColumns: readonly string[] }
    >
  >;
  readonly checkConstraints: ReadonlyMap<string, ReadonlySet<string>>;
}

function readString(row: SqlRow, key: string): string | null {
  const value = row[key];
  if (typeof value === "string") return value;
  if (Buffer.isBuffer(value)) return value.toString("latin1");
  if (typeof value === "number" || typeof value === "bigint") return String(value);
  return null;
}

function readInt(row: SqlRow, key: string): number {
  const value = row[key];
  if (typeof value === "number" && Number.isInteger(value)) return value;
  if (typeof value === "bigint") return Number(value);
  if (typeof value === "string" && /^[0-9]+$/.test(value)) return Number(value);
  throw new MigrationFencedError("INVALID_JOURNAL_ROW", `unexpected integer value for ${key}`);
}

/**
 * Produce the exact SHA-256 table fingerprint used by database/verify_initial_schema.py:
 * normalize named CONSTRAINT clause ordering while keeping column and index order intact.
 */
export function fingerprintShowCreateTable(tableName: string, createTableSql: string): string {
  if (!SAFE_TABLE_NAME.test(tableName)) {
    throw new MigrationFencedError("INVALID_TABLE_NAME", "unrecognized table name");
  }
  const lines = `${tableName}\t${createTableSql}`.split("\n");
  const constraints = lines
    .filter((line) => line.startsWith("  CONSTRAINT "))
    .map((line) => (line.endsWith(",") ? line.slice(0, -1) : line))
    .sort();
  const remainder = lines.filter((line) => !line.startsWith("  CONSTRAINT "));
  const canonical = [...remainder, ...constraints].join("\n");
  return createHash("sha256").update(canonical, "utf8").digest("hex").toUpperCase();
}

function advisoryLockName(database: string): string {
  const digest = createHash("sha256").update(database, "ascii").digest("hex").slice(0, 48);
  return `gb.migrate:${digest}`;
}

async function isIdleAutocommit(executor: SqlExecutor): Promise<boolean> {
  // START TRANSACTION leaves @@autocommit enabled. A no-op returns the current
  // protocol status on both engines without committing or rolling back caller work.
  const { serverStatus } = await executor.executeStatic("DO 0");
  const transactionFlags =
    SERVER_STATUS_IN_TRANS | SERVER_STATUS_IN_TRANS_READONLY | SERVER_STATUS_AUTOCOMMIT;
  return (
    serverStatus !== undefined &&
    Number.isInteger(serverStatus) &&
    serverStatus >= 0 &&
    serverStatus <= 0xffff &&
    (serverStatus & transactionFlags) === SERVER_STATUS_AUTOCOMMIT
  );
}

export async function prepareStorageSession(executor: SqlExecutor): Promise<void> {
  try {
    if (await isIdleAutocommit(executor)) {
      // Each autocommit read gets a fresh snapshot that excludes uncommitted phases.
      await executor.executeStatic("SET SESSION TRANSACTION ISOLATION LEVEL REPEATABLE READ");
      return;
    }
  } catch {
    // Treat unavailable status or isolation as unsafe without exposing driver errors.
  }
  throw new MigrationFencedError(
    "PREFLIGHT_FAILED",
    "storage checks require idle autocommit and repeatable read isolation",
  );
}

async function preflightSession(
  executor: SqlExecutor,
  expectedDatabase: string,
): Promise<{ readonly engine: EngineFamily; readonly engineVersion: string }> {
  const result = await executor.execute(
    "SELECT VERSION() AS engine_version, DATABASE() AS current_db, @@session.autocommit AS autocommit",
    [],
  );
  const row = result.rows[0];
  if (!row) {
    throw new MigrationFencedError("PREFLIGHT_FAILED", "could not identify storage session");
  }
  const engineVersion = readString(row, "engine_version");
  const currentDb = readString(row, "current_db");
  const autocommit = readString(row, "autocommit");
  if (
    !engineVersion ||
    !Object.hasOwn(SUPPORTED_ENGINE_VERSIONS, engineVersion) ||
    currentDb !== expectedDatabase ||
    autocommit !== "1"
  ) {
    throw new MigrationFencedError(
      "PREFLIGHT_FAILED",
      "unsupported engine version, database mismatch, or non-autocommit session",
    );
  }
  await prepareStorageSession(executor);
  await executor.executeStatic("SET NAMES ascii COLLATE ascii_bin");
  await executor.executeStatic(
    `SET SESSION sql_mode='${STRICT_SQL_MODE}', foreign_key_checks=1, unique_checks=1, sql_quote_show_create=1, time_zone='+00:00'`,
  );
  if (engineVersion === MARIADB_ENGINE_VERSION) {
    await executor.executeStatic("SET SESSION check_constraint_checks=1");
  }
  return { engine: SUPPORTED_ENGINE_VERSIONS[engineVersion]!, engineVersion };
}

async function listCatalogTables(executor: SqlExecutor): Promise<ReadonlySet<string>> {
  const tableRows = await executor.execute(
    "SELECT TABLE_NAME AS table_name, TABLE_TYPE AS table_type " +
      "FROM information_schema.TABLES WHERE TABLE_SCHEMA = BINARY DATABASE()",
    [],
  );
  const tables = new Set<string>();
  for (const row of tableRows.rows) {
    const name = readString(row, "table_name");
    const kind = readString(row, "table_type");
    if (!name || kind !== "BASE TABLE" || !SAFE_TABLE_NAME.test(name)) {
      throw new MigrationFencedError("UNRECOGNIZED_CATALOG_OBJECT", "unrecognized catalog object");
    }
    tables.add(name);
  }
  for (const [metaTable, schemaColumn] of [
    ["TRIGGERS", "TRIGGER_SCHEMA"],
    ["EVENTS", "EVENT_SCHEMA"],
    ["ROUTINES", "ROUTINE_SCHEMA"],
  ] as const) {
    const extra = await executor.execute(
      `SELECT 1 AS present FROM information_schema.${metaTable} WHERE ${schemaColumn} = BINARY DATABASE() LIMIT 1`,
      [],
    );
    if (extra.rows.length > 0) {
      throw new MigrationFencedError(
        "UNEXPECTED_CATALOG_OBJECT",
        `unexpected object in information_schema.${metaTable}`,
      );
    }
  }
  return tables;
}

async function tableFingerprint(executor: SqlExecutor, tableName: string): Promise<string> {
  if (!SAFE_TABLE_NAME.test(tableName)) {
    throw new MigrationFencedError("INVALID_TABLE_NAME", "unrecognized table name");
  }
  const result = await executor.executeStatic(`SHOW CREATE TABLE \`${tableName}\``);
  if (result.rows.length !== 1) {
    throw new MigrationFencedError("UNRECOGNIZED_TABLE", `could not inspect table ${tableName}`);
  }
  const row = result.rows[0]!;
  const actualName = readString(row, "Table");
  const createSql = readString(row, "Create Table");
  if (actualName !== tableName || !createSql) {
    throw new MigrationFencedError(
      "UNRECOGNIZED_TABLE",
      `malformed SHOW CREATE TABLE for ${tableName}`,
    );
  }
  return fingerprintShowCreateTable(tableName, createSql);
}

async function inspectStructuralCatalog(executor: SqlExecutor): Promise<CatalogSnapshot> {
  const tables = await listCatalogTables(executor);

  const colRes = await executor.execute(
    "SELECT TABLE_NAME AS table_name, COLUMN_NAME AS column_name, DATA_TYPE AS data_type, " +
      "IS_NULLABLE AS is_nullable, COLUMN_TYPE AS column_type " +
      "FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = BINARY DATABASE()",
    [],
  );
  const columns = new Map<
    string,
    Map<string, { dataType: string; nullable: boolean; columnType: string }>
  >();
  for (const row of colRes.rows) {
    const table = readString(row, "table_name");
    const col = readString(row, "column_name");
    const dataType = readString(row, "data_type")?.toLowerCase();
    const isNullable = readString(row, "is_nullable")?.toUpperCase();
    const columnType = readString(row, "column_type")?.toLowerCase();
    if (!table || !col || !dataType || !isNullable || !columnType) {
      throw new MigrationFencedError("CATALOG_INSPECTION_FAILED", "malformed COLUMNS metadata");
    }
    let tableCols = columns.get(table);
    if (!tableCols) {
      tableCols = new Map();
      columns.set(table, tableCols);
    }
    tableCols.set(col, {
      dataType,
      nullable: isNullable === "YES",
      columnType,
    });
  }

  const idxRes = await executor.execute(
    "SELECT TABLE_NAME AS table_name, INDEX_NAME AS index_name, COLUMN_NAME AS column_name, " +
      "NON_UNIQUE AS non_unique, SEQ_IN_INDEX AS seq_in_index " +
      "FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = BINARY DATABASE() " +
      "ORDER BY TABLE_NAME, INDEX_NAME, SEQ_IN_INDEX",
    [],
  );
  const indexes = new Map<string, Map<string, { columns: string[]; unique: boolean }>>();
  for (const row of idxRes.rows) {
    const table = readString(row, "table_name");
    const indexName = readString(row, "index_name");
    const col = readString(row, "column_name");
    const nonUnique = readString(row, "non_unique");
    if (!table || !indexName || !col || nonUnique === null) {
      throw new MigrationFencedError("CATALOG_INSPECTION_FAILED", "malformed STATISTICS metadata");
    }
    let tableIdx = indexes.get(table);
    if (!tableIdx) {
      tableIdx = new Map();
      indexes.set(table, tableIdx);
    }
    let entry = tableIdx.get(indexName);
    if (!entry) {
      entry = { columns: [], unique: nonUnique === "0" };
      tableIdx.set(indexName, entry);
    }
    entry.columns.push(col);
  }

  const fkRes = await executor.execute(
    "SELECT TABLE_NAME AS table_name, CONSTRAINT_NAME AS constraint_name, " +
      "COLUMN_NAME AS column_name, REFERENCED_TABLE_NAME AS referenced_table_name, " +
      "REFERENCED_COLUMN_NAME AS referenced_column_name, ORDINAL_POSITION AS ordinal_position " +
      "FROM information_schema.KEY_COLUMN_USAGE " +
      "WHERE TABLE_SCHEMA = BINARY DATABASE() AND REFERENCED_TABLE_NAME IS NOT NULL " +
      "ORDER BY TABLE_NAME, CONSTRAINT_NAME, ORDINAL_POSITION",
    [],
  );
  const foreignKeys = new Map<
    string,
    Map<string, { columns: string[]; referencedTable: string; referencedColumns: string[] }>
  >();
  for (const row of fkRes.rows) {
    const table = readString(row, "table_name");
    const name = readString(row, "constraint_name");
    const col = readString(row, "column_name");
    const refTable = readString(row, "referenced_table_name");
    const refCol = readString(row, "referenced_column_name");
    if (!table || !name || !col || !refTable || !refCol) {
      throw new MigrationFencedError("CATALOG_INSPECTION_FAILED", "malformed FK metadata");
    }
    let tableFks = foreignKeys.get(table);
    if (!tableFks) {
      tableFks = new Map();
      foreignKeys.set(table, tableFks);
    }
    let entry = tableFks.get(name);
    if (!entry) {
      entry = { columns: [], referencedTable: refTable, referencedColumns: [] };
      tableFks.set(name, entry);
    }
    entry.columns.push(col);
    entry.referencedColumns.push(refCol);
  }

  const ckRes = await executor.execute(
    "SELECT TABLE_NAME AS table_name, CONSTRAINT_NAME AS constraint_name " +
      "FROM information_schema.TABLE_CONSTRAINTS " +
      "WHERE CONSTRAINT_SCHEMA = BINARY DATABASE() AND CONSTRAINT_TYPE = ?",
    ["CHECK"],
  );
  const checkConstraints = new Map<string, Set<string>>();
  for (const row of ckRes.rows) {
    const table = readString(row, "table_name");
    const name = readString(row, "constraint_name");
    if (!table || !name) {
      throw new MigrationFencedError("CATALOG_INSPECTION_FAILED", "malformed CHECK metadata");
    }
    let tableCks = checkConstraints.get(table);
    if (!tableCks) {
      tableCks = new Set();
      checkConstraints.set(table, tableCks);
    }
    tableCks.add(name);
  }

  return { tables, columns, indexes, foreignKeys, checkConstraints };
}

function sameStringArray(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((item, idx) => item === right[idx]);
}

function matchesMigration0002Prefix(
  snapshot: CatalogSnapshot,
  completedSteps: number,
  steps: readonly MigrationStepPostcondition[],
): boolean {
  const expectedTables = new Set<string>(MIGRATION_0001_TABLES);
  for (let i = 0; i < completedSteps; i++) {
    const step = steps[i]!;
    if (step.createsTable) {
      expectedTables.add(step.targetTable);
    }
  }
  if (snapshot.tables.size !== expectedTables.size) {
    return false;
  }
  for (const table of expectedTables) {
    if (!snapshot.tables.has(table)) {
      return false;
    }
  }

  // Verify every completed step's expected postconditions are present.
  for (let i = 0; i < completedSteps; i++) {
    const step = steps[i]!;
    const tableCols = snapshot.columns.get(step.targetTable);
    if (!tableCols) return false;
    for (const col of step.columns) {
      const actual = tableCols.get(col.name);
      if (
        !actual ||
        actual.dataType !== col.dataType ||
        actual.nullable !== col.nullable ||
        (col.columnTypeContains !== undefined &&
          !actual.columnType.includes(col.columnTypeContains))
      ) {
        return false;
      }
    }
    const tableIdxs = snapshot.indexes.get(step.targetTable);
    for (const idx of step.indexes) {
      const actual = tableIdxs?.get(idx.name);
      if (
        !actual ||
        actual.unique !== idx.unique ||
        !sameStringArray(actual.columns, idx.columns)
      ) {
        return false;
      }
    }
    const tableFks = snapshot.foreignKeys.get(step.targetTable);
    for (const fk of step.foreignKeys) {
      const actual = tableFks?.get(fk.name);
      if (
        !actual ||
        actual.referencedTable !== fk.referencedTable ||
        !sameStringArray(actual.columns, fk.columns) ||
        !sameStringArray(actual.referencedColumns, fk.referencedColumns)
      ) {
        return false;
      }
    }
    const tableCks = snapshot.checkConstraints.get(step.targetTable);
    for (const ck of step.checkConstraints) {
      if (!tableCks?.has(ck.name)) {
        return false;
      }
    }
  }

  // Verify NO postconditions from uncompleted later steps have leaked into the catalog (partial DDL guard).
  for (let i = completedSteps; i < steps.length; i++) {
    const step = steps[i]!;
    if (step.createsTable) {
      if (snapshot.tables.has(step.targetTable)) {
        return false;
      }
      continue;
    }
    const tableCols = snapshot.columns.get(step.targetTable);
    for (const col of step.columns) {
      const actual = tableCols?.get(col.name);
      if (
        col.columnTypeContains !== undefined &&
        col.table === "outbox" &&
        col.name === "delivery_state"
      ) {
        // outbox.delivery_state existed in 0001; ensure 'suppressed' has not appeared prematurely.
        if (actual && actual.columnType.includes("'suppressed'")) {
          return false;
        }
      } else if (actual !== undefined) {
        return false;
      }
    }
    const tableIdxs = snapshot.indexes.get(step.targetTable);
    for (const idx of step.indexes) {
      if (tableIdxs?.has(idx.name)) {
        return false;
      }
    }
    const tableCks = snapshot.checkConstraints.get(step.targetTable);
    for (const ck of step.checkConstraints) {
      if (tableCks?.has(ck.name)) {
        return false;
      }
    }
  }

  return true;
}

// Each DDL replaces the expected fingerprint of exactly one table. Preserve
// every other table, including all constraints inherited from migration 0001.
export async function verifyExactCatalog(
  executor: SqlExecutor,
  engineVersion: string,
  migrations: readonly LoadedMigration[],
  completedSteps: number,
): Promise<void> {
  const expected = new Map<string, string>();
  for (const migration of migrations) {
    const manifest = migration.definition.engineCatalogManifests[engineVersion];
    if (!manifest || manifest.length !== migration.targets.length) {
      throw new MigrationFencedError(
        "ENGINE_MANIFEST_REQUIRED",
        "missing or incomplete engine catalog manifest",
      );
    }
    const count = migration.definition.id === 1 ? migration.targets.length : completedSteps;
    for (let i = 0; i < count; i++) expected.set(migration.targets[i]!, manifest[i]!);
  }
  // Metadata visibility is privilege-filtered. An inaccessible journal must
  // never be mistaken for a pristine installation.
  if (completedSteps === 0) {
    try {
      await executor.execute("SELECT migration_id FROM schema_migrations LIMIT 1", []);
      throw new MigrationFencedError("CATALOG_MISMATCH", "a later migration has started");
    } catch (error) {
      if (!(error instanceof Error && "code" in error && error.code === "ER_NO_SUCH_TABLE"))
        throw error;
    }
  }
  const tables = await listCatalogTables(executor);
  if (tables.size !== expected.size)
    throw new MigrationFencedError("CATALOG_MISMATCH", "unexpected catalog table set");
  for (const [name, digest] of expected) {
    if (!tables.has(name) || (await tableFingerprint(executor, name)) !== digest) {
      throw new MigrationFencedError(
        "CATALOG_MISMATCH",
        `table ${name} differs from the engine catalog manifest`,
      );
    }
  }
}

// Only an offline, empty installation has a defined data transition in 0002.
// A private maintenance socket excludes reconnects. Check the server fence
// and drain on every retry and again before advancing the journal.
async function verifyOfflineEmpty(executor: SqlExecutor): Promise<void> {
  const settings = await executor.execute(
    "SELECT @@global.skip_networking AS private_only, @@global.read_only AS read_only",
    [],
  );
  const clients = await executor.executeStatic("SHOW GLOBAL STATUS LIKE 'Threads_connected'");
  if (
    settings.rows.length !== 1 ||
    readString(settings.rows[0]!, "private_only") !== "1" ||
    readString(settings.rows[0]!, "read_only") !== "1" ||
    clients.rows.length !== 1 ||
    readString(clients.rows[0]!, "Value") !== "1"
  ) {
    throw new MigrationFencedError(
      "ISOLATION_REQUIRED",
      "migration requires a private read-only server with all other clients drained",
    );
  }
  for (const name of await listCatalogTables(executor)) {
    if (name === "schema_installation" || name === "schema_migrations") continue;
    if ((await executor.execute(`SELECT 1 AS present FROM \`${name}\` LIMIT 1`, [])).rows.length) {
      throw new MigrationFencedError(
        "BACKFILL_REQUIRED",
        "existing application data requires a reviewed scoped backfill before upgrade",
      );
    }
  }
}

async function verify0001InstallationRow(
  executor: SqlExecutor,
  expectedGeneration: string,
): Promise<{ readonly ownerEpoch: bigint }> {
  const rows = await executor.execute(
    "SELECT migration_id, source_version, target_version, HEX(migration_digest) AS migration_digest, " +
      "HEX(storage_generation) AS storage_generation, compatible_binary_set, owner_epoch, " +
      "completed_steps, phase " +
      "FROM schema_installation WHERE singleton = ?",
    [1],
  );
  if (rows.rows.length !== 1) {
    throw new MigrationFencedError(
      "MISSING_0001_INSTALLATION",
      "schema_installation record for migration 0001 is missing",
    );
  }
  const row = rows.rows[0]!;
  const migrationId = readInt(row, "migration_id");
  const sourceVersion = readInt(row, "source_version");
  const targetVersion = readInt(row, "target_version");
  const digest = readString(row, "migration_digest")?.toUpperCase();
  const generation = readString(row, "storage_generation")?.toUpperCase();
  const binarySet = readString(row, "compatible_binary_set");
  const ownerEpoch = parseUint64(row.owner_epoch, "schema_installation.owner_epoch");
  const completedSteps = readInt(row, "completed_steps");
  const phase = readString(row, "phase");

  if (
    migrationId !== 1 ||
    sourceVersion !== 0 ||
    targetVersion !== 1 ||
    digest !== MIGRATION_0001_DIGEST ||
    generation !== expectedGeneration ||
    binarySet !== MIGRATION_0001_BINARY_SET ||
    completedSteps !== 20 ||
    phase !== "activated"
  ) {
    throw new MigrationFencedError(
      "INVALID_0001_INSTALLATION",
      "schema_installation does not match an activated migration 0001 for this generation",
    );
  }
  return { ownerEpoch };
}

export function verify0001Bootstrap(
  row: SqlRow,
  generation: string,
  installationEpoch: bigint,
): void {
  if (
    readInt(row, "migration_id") !== 1 ||
    parseUint64(row.owner_epoch, "schema_migrations.owner_epoch") !== installationEpoch ||
    readInt(row, "source_version") !== 0 ||
    readInt(row, "target_version") !== 1 ||
    readString(row, "migration_digest")?.toUpperCase() !== MIGRATION_0001_DIGEST ||
    readString(row, "storage_generation")?.toUpperCase() !== generation ||
    readString(row, "compatible_binary_set") !== MIGRATION_0001_BINARY_SET ||
    readInt(row, "completed_steps") !== 20 ||
    readInt(row, "total_steps") !== 20 ||
    readString(row, "phase") !== "activated"
  ) {
    throw new MigrationFencedError(
      "JOURNAL_BOOTSTRAP_MISMATCH",
      "bootstrapped migration 0001 row in schema_migrations differs from verified 0001 identity",
    );
  }
}

async function captureAllTableDigests(
  executor: SqlExecutor,
): Promise<Readonly<Record<string, string>>> {
  const tables = [...(await listCatalogTables(executor))].sort();
  const digests: Record<string, string> = {};
  for (const table of tables) {
    digests[table] = await tableFingerprint(executor, table);
  }
  return digests;
}

/**
 * Forward-only migration runner implementing ADR 0300 D1 and GB-T5.S1 §2:
 * - Preserves migration 0001's schema_installation intact for database/verify_initial_schema.py
 * - Bootstraps the per-migration schema_migrations journal from the verified 0001 record
 * - Serializes migration ownership with a connection-held lock and monotonic owner_epoch fence
 * - Reconciles recorded progress against actual catalog postconditions on interruption/retry
 * - Fails closed without partial advancement on digest/generation/catalog/owner mismatches.
 */
export async function runMigrations(
  executor: SqlExecutor,
  options: MigrationRunOptions,
): Promise<MigrationRunResult> {
  const {
    database,
    generation: rawGeneration,
    mode,
    targetVersion,
    migrationsDir,
    captureCatalogDigests,
  } = options;
  if (!GENERATION_HEX.test(rawGeneration)) {
    throw new MigrationFencedError(
      "INVALID_GENERATION",
      "storage generation must be 32 hexadecimal characters",
    );
  }
  const generation = rawGeneration.toUpperCase();
  if (mode !== "apply" && mode !== "verify")
    throw new MigrationFencedError("INVALID_MODE", "migration mode must be apply or verify");
  if (targetVersion !== 1 && targetVersion !== 2)
    throw new MigrationFencedError("UNSUPPORTED_VERSION", "unsupported migration target");
  const loaded = loadMigrations(migrationsDir);
  const migration0002 = loaded[1]!;

  const { engine, engineVersion } = await preflightSession(executor, database);
  const lockKey = advisoryLockName(database);
  const lockRes = await executor.execute("SELECT GET_LOCK(?, 0) AS lock_acquired", [lockKey]);
  const lockVal = lockRes.rows[0] ? readString(lockRes.rows[0], "lock_acquired") : null;
  if (lockVal !== "1") {
    throw new MigrationFencedError(
      "MIGRATION_ALREADY_OWNED",
      "migration advisory lock is already held by another owner",
    );
  }

  try {
    const tablesBefore = await listCatalogTables(executor);
    if (!tablesBefore.has("schema_installation")) {
      throw new MigrationFencedError(
        "MISSING_0001_INSTALLATION",
        "migration 0001 must be installed and activated before running forward migrations",
      );
    }
    const installation0001 = await verify0001InstallationRow(executor, generation);

    if (targetVersion === 1) {
      await verifyExactCatalog(executor, engineVersion, loaded, 0);
      return {
        status: "verified",
        engine,
        engineVersion,
        targetVersion: 1,
        storageGeneration: generation,
        compatibleBinarySet: MIGRATION_0001_BINARY_SET,
        ownerEpoch: formatUint64(installation0001.ownerEpoch),
        completedSteps: 20,
        resumedUnjournaledStep: false,
        ...(captureCatalogDigests
          ? { catalogDigests: await captureAllTableDigests(executor) }
          : {}),
      };
    }

    const verifyPrefix = (step: number) =>
      verifyExactCatalog(executor, engineVersion, loaded, step);

    const insertBootstrapAnd0002Rows = async (): Promise<void> => {
      await executor.executeStatic("START TRANSACTION");
      try {
        await executor.execute(
          "INSERT INTO schema_migrations " +
            "(migration_id, source_version, target_version, migration_digest, storage_generation, " +
            "compatible_binary_set, owner_epoch, completed_steps, total_steps, phase, updated_at_utc) " +
            "VALUES (?, ?, ?, UNHEX(?), UNHEX(?), ?, ?, ?, ?, ?, UTC_TIMESTAMP(6))",
          [
            1,
            0,
            1,
            MIGRATION_0001_DIGEST,
            generation,
            MIGRATION_0001_BINARY_SET,
            installation0001.ownerEpoch,
            20,
            20,
            "activated",
          ],
        );
        await executor.execute(
          "INSERT INTO schema_migrations " +
            "(migration_id, source_version, target_version, migration_digest, storage_generation, " +
            "compatible_binary_set, owner_epoch, completed_steps, total_steps, phase, updated_at_utc) " +
            "VALUES (?, ?, ?, UNHEX(?), UNHEX(?), ?, ?, ?, ?, ?, UTC_TIMESTAMP(6))",
          [
            migration0002.definition.id,
            migration0002.definition.sourceVersion,
            migration0002.definition.targetVersion,
            migration0002.definition.digest,
            generation,
            migration0002.definition.compatibleBinarySet,
            1n,
            1,
            migration0002.definition.totalSteps,
            "planned",
          ],
        );
        await executor.executeStatic("COMMIT");
      } catch (error) {
        await executor.executeStatic("ROLLBACK").catch(() => undefined);
        throw error;
      }
    };

    let ownerEpoch = 1n;
    let recordedCompleted = 0;
    let actualCompleted = 0;
    let currentPhase = "planned";
    let resumedUnjournaledStep = false;

    if (!tablesBefore.has("schema_migrations")) {
      // Pure 0001 catalog must match exact 0001 manifest before any upgrade begins.
      await verifyExactCatalog(executor, engineVersion, loaded, 0);
      if (mode === "verify") {
        throw new MigrationFencedError(
          "MIGRATION_NOT_ACTIVATED",
          "migration 0002 is not activated",
        );
      }
      await verifyOfflineEmpty(executor);
      // Step 1 creates the per-migration journal table schema_migrations.
      await executor.executeStatic(migration0002.statements[0]!);
      const afterStep1 = await inspectStructuralCatalog(executor);
      if (!matchesMigration0002Prefix(afterStep1, 1, MIGRATION_0002_STEP_POSTCONDITIONS)) {
        throw new MigrationFencedError(
          "CATALOG_MISMATCH",
          "schema_migrations catalog postcondition failed after step 1",
        );
      }
      await verifyPrefix(1);
      await verifyOfflineEmpty(executor);
      await insertBootstrapAnd0002Rows();
      ownerEpoch = 1n;
      recordedCompleted = 1;
      actualCompleted = 1;
      currentPhase = "planned";
    } else {
      const existingRows = await executor.execute(
        "SELECT migration_id, source_version, target_version, HEX(migration_digest) AS migration_digest, " +
          "HEX(storage_generation) AS storage_generation, compatible_binary_set, owner_epoch, " +
          "completed_steps, total_steps, phase " +
          "FROM schema_migrations ORDER BY migration_id ASC",
        [],
      );
      if (existingRows.rows.length === 0) {
        // Crash recovery: schema_migrations was created by step 1 before bootstrap rows were written.
        const currentCatalog = await inspectStructuralCatalog(executor);
        if (!matchesMigration0002Prefix(currentCatalog, 1, MIGRATION_0002_STEP_POSTCONDITIONS)) {
          throw new MigrationFencedError(
            "CATALOG_MISMATCH",
            "empty schema_migrations journal does not match step 1 catalog postcondition",
          );
        }
        await verifyPrefix(1);
        if (mode === "verify") {
          throw new MigrationFencedError(
            "MIGRATION_NOT_ACTIVATED",
            "migration 0002 journal bootstrap is incomplete",
          );
        }
        await verifyOfflineEmpty(executor);
        await insertBootstrapAnd0002Rows();
        ownerEpoch = 1n;
        recordedCompleted = 1;
        actualCompleted = 1;
        currentPhase = "planned";
        resumedUnjournaledStep = true;
      } else {
        if (
          existingRows.rows.length !== 2 ||
          readInt(existingRows.rows[0]!, "migration_id") !== 1 ||
          readInt(existingRows.rows[1]!, "migration_id") !== 2
        ) {
          throw new MigrationFencedError(
            "UNSUPPORTED_JOURNAL",
            "expected exactly migrations 0001 and 0002 in order",
          );
        }
        verify0001Bootstrap(existingRows.rows[0]!, generation, installation0001.ownerEpoch);

        const row2 = existingRows.rows[1]!;
        if (
          readInt(row2, "source_version") !== migration0002.definition.sourceVersion ||
          readInt(row2, "target_version") !== migration0002.definition.targetVersion ||
          readString(row2, "migration_digest")?.toUpperCase() !== migration0002.definition.digest ||
          readString(row2, "storage_generation")?.toUpperCase() !== generation ||
          readString(row2, "compatible_binary_set") !==
            migration0002.definition.compatibleBinarySet ||
          readInt(row2, "total_steps") !== migration0002.definition.totalSteps
        ) {
          throw new MigrationFencedError(
            "MIGRATION_IDENTITY_MISMATCH",
            "migration 0002 identity, digest, generation, or compatible binary set differs",
          );
        }

        const recordedEpoch = parseUint64(row2.owner_epoch, "schema_migrations.owner_epoch");
        recordedCompleted = readInt(row2, "completed_steps");
        const phase = readString(row2, "phase");
        if (!phase) {
          throw new MigrationFencedError("INVALID_PHASE", "migration 0002 phase is missing");
        }
        currentPhase = phase;

        const catalog = await inspectStructuralCatalog(executor);
        if (
          (phase === "activated" || phase === "contracted") &&
          recordedCompleted === migration0002.definition.totalSteps
        ) {
          if (
            !matchesMigration0002Prefix(
              catalog,
              migration0002.definition.totalSteps,
              MIGRATION_0002_STEP_POSTCONDITIONS,
            )
          ) {
            throw new MigrationFencedError(
              "CATALOG_MISMATCH",
              "activated migration 0002 catalog drifted from expected postconditions",
            );
          }
          await verifyPrefix(migration0002.definition.totalSteps);
          return {
            status: mode === "verify" ? "verified" : "already_activated",
            engine,
            engineVersion,
            targetVersion: 2,
            storageGeneration: generation,
            compatibleBinarySet: migration0002.definition.compatibleBinarySet,
            ownerEpoch: formatUint64(recordedEpoch),
            completedSteps: recordedCompleted,
            resumedUnjournaledStep: false,
            ...(captureCatalogDigests
              ? { catalogDigests: await captureAllTableDigests(executor) }
              : {}),
          };
        }

        if (mode === "verify") {
          throw new MigrationFencedError(
            "MIGRATION_NOT_ACTIVATED",
            `migration 0002 is in phase ${phase} (${recordedCompleted}/${migration0002.definition.totalSteps})`,
          );
        }

        if (
          (phase !== "planned" && phase !== "expanded" && phase !== "verified") ||
          (phase !== "planned" && recordedCompleted !== migration0002.definition.totalSteps) ||
          recordedCompleted < 1 ||
          recordedCompleted > migration0002.definition.totalSteps
        ) {
          throw new MigrationFencedError(
            "UNSUPPORTED_MIGRATION_PHASE",
            `cannot resume migration 0002 in phase ${phase} at step ${recordedCompleted}`,
          );
        }

        // Check owner_epoch exhaustion before writing anything.
        const nextEpoch = checkedIncrementUint64(recordedEpoch, "schema_migrations.owner_epoch");

        // Reconcile actual catalog against recorded progress (or exactly +1 unjournaled DDL step).
        if (
          matchesMigration0002Prefix(catalog, recordedCompleted, MIGRATION_0002_STEP_POSTCONDITIONS)
        ) {
          actualCompleted = recordedCompleted;
        } else if (
          recordedCompleted < migration0002.definition.totalSteps &&
          matchesMigration0002Prefix(
            catalog,
            recordedCompleted + 1,
            MIGRATION_0002_STEP_POSTCONDITIONS,
          )
        ) {
          actualCompleted = recordedCompleted + 1;
          resumedUnjournaledStep = true;
        } else {
          throw new MigrationFencedError(
            "CATALOG_MISMATCH",
            `catalog differs from recorded migration progress at step ${recordedCompleted}`,
          );
        }

        await verifyPrefix(actualCompleted);
        await verifyOfflineEmpty(executor);
        const fenceUpdate = await executor.execute(
          "UPDATE schema_migrations SET owner_epoch = ?, updated_at_utc = UTC_TIMESTAMP(6) " +
            "WHERE migration_id = ? AND owner_epoch = ?",
          [nextEpoch, 2, recordedEpoch],
        );
        if (fenceUpdate.affectedRows !== 1) {
          throw new MigrationFencedError(
            "OWNER_FENCE_LOST",
            "migration owner_epoch changed concurrently during fence acquisition",
          );
        }
        ownerEpoch = nextEpoch;

        if (actualCompleted > recordedCompleted) {
          const reconcileUpdate = await executor.execute(
            "UPDATE schema_migrations SET completed_steps = ?, updated_at_utc = UTC_TIMESTAMP(6) " +
              "WHERE migration_id = ? AND owner_epoch = ?",
            [actualCompleted, 2, ownerEpoch],
          );
          if (reconcileUpdate.affectedRows !== 1) {
            throw new MigrationFencedError(
              "OWNER_FENCE_LOST",
              "migration owner_epoch lost while recording reconciled step",
            );
          }
          recordedCompleted = actualCompleted;
        }
      }
    }

    // Execute remaining DDL steps one by one, checking catalog postconditions after every step.
    for (let index = actualCompleted; index < migration0002.definition.totalSteps; index++) {
      await executor.executeStatic(migration0002.statements[index]!);
      const nextStep = index + 1;
      const snapshot = await inspectStructuralCatalog(executor);
      if (!matchesMigration0002Prefix(snapshot, nextStep, MIGRATION_0002_STEP_POSTCONDITIONS)) {
        throw new MigrationFencedError(
          "CATALOG_MISMATCH",
          `catalog postcondition failed after applying step ${nextStep}`,
        );
      }
      await verifyPrefix(nextStep);
      await verifyOfflineEmpty(executor);
      const progressUpdate = await executor.execute(
        "UPDATE schema_migrations SET completed_steps = ?, updated_at_utc = UTC_TIMESTAMP(6) " +
          "WHERE migration_id = ? AND owner_epoch = ?",
        [nextStep, 2, ownerEpoch],
      );
      if (progressUpdate.affectedRows !== 1) {
        throw new MigrationFencedError(
          "OWNER_FENCE_LOST",
          `migration owner_epoch lost after step ${nextStep}`,
        );
      }
      recordedCompleted = nextStep;
    }

    // Transition through ordered forward phases: planned -> expanded -> verified -> activated.
    const phasesToAdvance: readonly ("expanded" | "verified" | "activated")[] =
      currentPhase === "planned"
        ? ["expanded", "verified", "activated"]
        : currentPhase === "expanded"
          ? ["verified", "activated"]
          : ["activated"];

    for (const nextPhase of phasesToAdvance) {
      if (nextPhase === "verified" || nextPhase === "activated") {
        const finalCatalog = await inspectStructuralCatalog(executor);
        if (
          !matchesMigration0002Prefix(
            finalCatalog,
            migration0002.definition.totalSteps,
            MIGRATION_0002_STEP_POSTCONDITIONS,
          )
        ) {
          throw new MigrationFencedError(
            "CATALOG_MISMATCH",
            "final catalog verification failed before activation",
          );
        }
        await verifyPrefix(migration0002.definition.totalSteps);
      }
      await verifyOfflineEmpty(executor);
      const phaseUpdate = await executor.execute(
        "UPDATE schema_migrations SET phase = ?, updated_at_utc = UTC_TIMESTAMP(6) " +
          "WHERE migration_id = ? AND owner_epoch = ? AND completed_steps = ?",
        [nextPhase, 2, ownerEpoch, migration0002.definition.totalSteps],
      );
      if (phaseUpdate.affectedRows !== 1) {
        throw new MigrationFencedError(
          "OWNER_FENCE_LOST",
          `migration owner_epoch lost while transitioning to phase ${nextPhase}`,
        );
      }
    }

    const confirmRes = await executor.execute(
      "SELECT phase, completed_steps FROM schema_migrations WHERE migration_id = ?",
      [2],
    );
    const confirmed = confirmRes.rows[0];
    if (
      !confirmed ||
      readString(confirmed, "phase") !== "activated" ||
      readInt(confirmed, "completed_steps") !== migration0002.definition.totalSteps
    ) {
      throw new MigrationFencedError(
        "ACTIVATION_UNCONFIRMED",
        "migration 0002 activation did not persist",
      );
    }

    return {
      status: "applied",
      engine,
      engineVersion,
      targetVersion: 2,
      storageGeneration: generation,
      compatibleBinarySet: migration0002.definition.compatibleBinarySet,
      ownerEpoch: formatUint64(ownerEpoch),
      completedSteps: recordedCompleted,
      resumedUnjournaledStep,
      ...(captureCatalogDigests ? { catalogDigests: await captureAllTableDigests(executor) } : {}),
    };
  } finally {
    await executor.execute("SELECT RELEASE_LOCK(?)", [lockKey]).catch(() => undefined);
  }
}
