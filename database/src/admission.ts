import { isIdleAutocommit, verify0001Bootstrap, verifyExactCatalog } from "./runner.js";
import { parseUint64 } from "./counters.js";
import type { SqlExecutor, SqlRow } from "./client.js";
import {
  MIGRATION_0001_DIGEST,
  loadMigrations,
  MIGRATION_0001_BINARY_SET,
  MIGRATIONS,
  SUPPORTED_ENGINE_VERSIONS,
  type EngineFamily,
} from "./migrations.js";

const GENERATION_HEX = /^[0-9a-fA-F]{32}$/;

export interface StorageAdmissionRequest {
  readonly expectedDatabase: string;
  readonly expectedGeneration: string;
  readonly expectedSchemaVersion: 1 | 2;
  readonly compatibleBinarySet: readonly string[];
}

export type AdmissionIsolationReason =
  | "INVALID_REQUEST"
  | "UNSAFE_SESSION"
  | "QUERY_FAILED"
  | "UNSUPPORTED_ENGINE"
  | "DATABASE_MISMATCH"
  | "UNSAFE_INNODB_FLUSH"
  | "UNSAFE_SYNC_BINLOG"
  | "UNVERIFIABLE_LOG_BIN"
  | "MYSQL_REDO_DISABLED_OR_UNVERIFIABLE"
  | "SCHEMA_INSTALLATION_INVALID"
  | "SCHEMA_MIGRATIONS_INVALID"
  | "GENERATION_MISMATCH"
  | "MIGRATION_DIGEST_MISMATCH"
  | "MIGRATION_INCOMPLETE"
  | "BINARY_INCOMPATIBLE";

export type StorageAdmissionResult =
  | {
      readonly status: "ready";
      readonly engine: EngineFamily;
      readonly engineVersion: string;
      readonly schemaVersion: 1 | 2;
      readonly storageGeneration: string;
      readonly compatibleBinarySet: string;
      readonly durability: {
        readonly innodbFlushLogAtTrxCommit: 1;
        readonly logBinEnabled: boolean;
        readonly syncBinlog: number | null;
        readonly mysqlRedoLogEnabled: "ON" | "not_applicable";
      };
    }
  | {
      readonly status: "isolated";
      readonly reason: AdmissionIsolationReason;
      readonly detail: string;
    };

function isolate(reason: AdmissionIsolationReason, detail: string): StorageAdmissionResult {
  return { status: "isolated", reason, detail };
}

function readString(row: SqlRow, key: string): string | null {
  const value = row[key];
  if (typeof value === "string") return value;
  if (Buffer.isBuffer(value)) return value.toString("latin1");
  if (typeof value === "number" || typeof value === "bigint") return String(value);
  return null;
}

function parseExactIntegerSetting(value: unknown): number | null {
  if (typeof value === "number" && Number.isInteger(value)) {
    return value;
  }
  if (typeof value === "bigint") {
    const num = Number(value);
    return Number.isSafeInteger(num) ? num : null;
  }
  if (typeof value === "string" && /^-?[0-9]+$/.test(value)) {
    const num = Number(value);
    return Number.isSafeInteger(num) ? num : null;
  }
  return null;
}

function parseBooleanSetting(value: unknown): boolean | null {
  if (value === 1 || value === 1n || value === "1" || value === "ON" || value === "on") {
    return true;
  }
  if (value === 0 || value === 0n || value === "0" || value === "OFF" || value === "off") {
    return false;
  }
  return null;
}

/**
 * Reserve one dedicated session for the entire check.
 * Verify storage startup/promotion admission per ADR 0300 D1 and D2:
 * - Supported exact engine patch version and expected database
 * - Effective global durability settings: innodb_flush_log_at_trx_commit=1 always,
 *   sync_binlog=1 whenever log_bin is enabled
 * - On MySQL specifically: global status Innodb_redo_log_enabled=ON
 * - Schema identity, immutable migration digests, storage generation, activated/contracted phase,
 *   and compatible binary set.
 */
export async function verifyStorageAdmission(
  executor: SqlExecutor,
  request: StorageAdmissionRequest,
): Promise<StorageAdmissionResult> {
  const {
    expectedDatabase,
    expectedGeneration: generation,
    expectedSchemaVersion,
    compatibleBinarySet,
  } = request ?? {};
  if (
    typeof expectedDatabase !== "string" ||
    typeof generation !== "string" ||
    (expectedSchemaVersion !== 1 && expectedSchemaVersion !== 2) ||
    !GENERATION_HEX.test(generation) ||
    expectedDatabase.length === 0 ||
    !Array.isArray(compatibleBinarySet) ||
    compatibleBinarySet.length === 0
  ) {
    return isolate("INVALID_REQUEST", "storage admission request parameters are invalid");
  }
  // Snapshot the validated identifiers before the first asynchronous query.
  const compatibleBinaries = new Set<string>();
  for (const binary of compatibleBinarySet) {
    if (typeof binary !== "string") {
      return isolate("INVALID_REQUEST", "storage admission request parameters are invalid");
    }
    compatibleBinaries.add(binary);
  }
  const expectedGeneration = generation.toUpperCase();

  // A caller's repeatable-read snapshot can hide a committed successor migration.
  try {
    if (!(await isIdleAutocommit(executor))) {
      return isolate("UNSAFE_SESSION", "admission requires an idle autocommit session");
    }
  } catch {
    return isolate("UNSAFE_SESSION", "could not verify transaction status");
  }

  let preflightRow: SqlRow | undefined;
  try {
    const preflight = await executor.execute(
      "SELECT VERSION() AS engine_version, DATABASE() AS current_db, " +
        "@@global.innodb_flush_log_at_trx_commit AS flush_trx, " +
        "@@global.log_bin AS log_bin, @@global.sync_binlog AS sync_binlog",
      [],
    );
    preflightRow = preflight.rows[0];
  } catch {
    return isolate("QUERY_FAILED", "could not read engine identity and durability settings");
  }
  if (!preflightRow) {
    return isolate("QUERY_FAILED", "engine identity query returned no rows");
  }

  const engineVersion = readString(preflightRow, "engine_version");
  if (!engineVersion || !Object.hasOwn(SUPPORTED_ENGINE_VERSIONS, engineVersion)) {
    return isolate("UNSUPPORTED_ENGINE", "engine version is not a supported patch version");
  }
  const engine = SUPPORTED_ENGINE_VERSIONS[engineVersion]!;

  const currentDb = readString(preflightRow, "current_db");
  if (currentDb !== expectedDatabase) {
    return isolate("DATABASE_MISMATCH", "connected database does not match expected database");
  }

  const flushTrx = parseExactIntegerSetting(preflightRow.flush_trx);
  if (flushTrx !== 1) {
    return isolate("UNSAFE_INNODB_FLUSH", "innodb_flush_log_at_trx_commit must be 1 in all cases");
  }

  const logBinEnabled = parseBooleanSetting(preflightRow.log_bin);
  if (logBinEnabled === null) {
    return isolate("UNVERIFIABLE_LOG_BIN", "log_bin global setting could not be verified");
  }

  const syncBinlog = parseExactIntegerSetting(preflightRow.sync_binlog);
  if (logBinEnabled && syncBinlog !== 1) {
    return isolate("UNSAFE_SYNC_BINLOG", "sync_binlog must be 1 whenever log_bin is enabled");
  }

  let mysqlRedoLogEnabled: "ON" | "not_applicable" = "not_applicable";
  if (engine === "mysql") {
    let redoRows: readonly SqlRow[];
    try {
      const status = await executor.executeStatic(
        "SHOW GLOBAL STATUS LIKE 'Innodb_redo_log_enabled'",
      );
      redoRows = status.rows;
    } catch {
      return isolate(
        "MYSQL_REDO_DISABLED_OR_UNVERIFIABLE",
        "MySQL Innodb_redo_log_enabled status could not be read",
      );
    }
    if (redoRows.length !== 1) {
      return isolate(
        "MYSQL_REDO_DISABLED_OR_UNVERIFIABLE",
        "MySQL Innodb_redo_log_enabled status is missing",
      );
    }
    const row = redoRows[0]!;
    const variableName = readString(row, "Variable_name");
    const value = readString(row, "Value");
    if (variableName !== "Innodb_redo_log_enabled" || value !== "ON") {
      return isolate(
        "MYSQL_REDO_DISABLED_OR_UNVERIFIABLE",
        "MySQL requires Innodb_redo_log_enabled=ON at startup and promotion",
      );
    }
    mysqlRedoLogEnabled = "ON";
  }

  // Always verify 0001 schema_installation record.
  let installationRows: readonly SqlRow[];
  try {
    const res = await executor.execute(
      "SELECT migration_id, source_version, target_version, HEX(migration_digest) AS migration_digest, " +
        "HEX(storage_generation) AS storage_generation, compatible_binary_set, owner_epoch, completed_steps, phase " +
        "FROM schema_installation WHERE singleton = ?",
      [1],
    );
    installationRows = res.rows;
  } catch {
    return isolate("SCHEMA_INSTALLATION_INVALID", "schema_installation could not be read");
  }
  if (installationRows.length !== 1) {
    return isolate("SCHEMA_INSTALLATION_INVALID", "schema_installation record is missing");
  }
  const inst = installationRows[0]!;
  let installationEpoch: bigint;
  try {
    installationEpoch = parseUint64(inst.owner_epoch, "schema_installation.owner_epoch");
  } catch {
    return isolate("SCHEMA_INSTALLATION_INVALID", "installation owner_epoch is invalid");
  }
  if (
    parseExactIntegerSetting(inst.migration_id) !== 1 ||
    parseExactIntegerSetting(inst.source_version) !== 0 ||
    parseExactIntegerSetting(inst.target_version) !== 1 ||
    parseExactIntegerSetting(inst.completed_steps) !== 20 ||
    readString(inst, "phase") !== "activated"
  ) {
    return isolate(
      "SCHEMA_INSTALLATION_INVALID",
      "schema_installation 0001 record is not activated",
    );
  }
  if (readString(inst, "migration_digest")?.toUpperCase() !== MIGRATION_0001_DIGEST) {
    return isolate(
      "MIGRATION_DIGEST_MISMATCH",
      "schema_installation digest differs from migration 0001",
    );
  }
  if (readString(inst, "storage_generation")?.toUpperCase() !== expectedGeneration) {
    return isolate("GENERATION_MISMATCH", "schema_installation storage generation differs");
  }

  const instBinarySet = readString(inst, "compatible_binary_set");
  if (instBinarySet !== MIGRATION_0001_BINARY_SET)
    return isolate("BINARY_INCOMPATIBLE", "installation binary set differs");
  if (expectedSchemaVersion === 1) {
    try {
      await verifyExactCatalog(executor, engineVersion, loadMigrations(), 0);
    } catch {
      return isolate("SCHEMA_INSTALLATION_INVALID", "could not verify a pristine v1 catalog");
    }
    if (!compatibleBinaries.has(instBinarySet)) {
      return isolate("BINARY_INCOMPATIBLE", "serving binary set does not admit schema v1");
    }
    return {
      status: "ready",
      engine,
      engineVersion,
      schemaVersion: expectedSchemaVersion,
      storageGeneration: expectedGeneration,
      compatibleBinarySet: instBinarySet,
      durability: {
        innodbFlushLogAtTrxCommit: 1,
        logBinEnabled,
        syncBinlog,
        mysqlRedoLogEnabled,
      },
    };
  }

  // Read the entire journal so an unknown successor cannot be hidden by the requested version.
  let journalRows: readonly SqlRow[];
  try {
    const res = await executor.execute(
      "SELECT migration_id, source_version, target_version, HEX(migration_digest) AS migration_digest, " +
        "HEX(storage_generation) AS storage_generation, compatible_binary_set, owner_epoch, " +
        "completed_steps, total_steps, phase " +
        "FROM schema_migrations ORDER BY migration_id ASC",
      [],
    );
    journalRows = res.rows;
  } catch {
    return isolate("SCHEMA_MIGRATIONS_INVALID", "schema_migrations journal could not be read");
  }

  const expectedDefs = MIGRATIONS.filter((def) => def.id <= expectedSchemaVersion);
  if (journalRows.length !== expectedDefs.length) {
    return isolate(
      "MIGRATION_INCOMPLETE",
      "schema_migrations does not contain every required ordered migration",
    );
  }

  try {
    verify0001Bootstrap(journalRows[0]!, expectedGeneration, installationEpoch);
  } catch {
    return isolate("SCHEMA_MIGRATIONS_INVALID", "migration 0001 differs from the installation");
  }

  let activeBinarySet = instBinarySet;
  for (let i = 1; i < expectedDefs.length; i++) {
    const expected = expectedDefs[i]!;
    const row = journalRows[i]!;
    try {
      parseUint64(row.owner_epoch, "owner_epoch");
    } catch {
      return isolate("SCHEMA_MIGRATIONS_INVALID", "owner_epoch is not a valid lossless uint64");
    }
    const id = parseExactIntegerSetting(row.migration_id);
    const sourceVersion = parseExactIntegerSetting(row.source_version);
    const targetVersion = parseExactIntegerSetting(row.target_version);
    const completed = parseExactIntegerSetting(row.completed_steps);
    const total = parseExactIntegerSetting(row.total_steps);
    const phase = readString(row, "phase");
    const digest = readString(row, "migration_digest")?.toUpperCase();
    const generation = readString(row, "storage_generation")?.toUpperCase();
    const binarySet = readString(row, "compatible_binary_set");

    if (
      id !== expected.id ||
      sourceVersion !== expected.sourceVersion ||
      targetVersion !== expected.targetVersion
    ) {
      return isolate(
        "SCHEMA_MIGRATIONS_INVALID",
        `migration ${expected.id} version metadata differs`,
      );
    }
    if (digest !== expected.digest) {
      return isolate("MIGRATION_DIGEST_MISMATCH", `migration ${expected.id} digest differs`);
    }
    if (generation !== expectedGeneration) {
      return isolate("GENERATION_MISMATCH", `migration ${expected.id} storage generation differs`);
    }
    if (
      completed !== expected.totalSteps ||
      total !== expected.totalSteps ||
      (phase !== "activated" && phase !== "contracted")
    ) {
      return isolate("MIGRATION_INCOMPLETE", `migration ${expected.id} is not activated`);
    }
    if (binarySet !== expected.compatibleBinarySet) {
      return isolate(
        "BINARY_INCOMPATIBLE",
        `migration ${expected.id} compatible binary set differs`,
      );
    }
    activeBinarySet = binarySet;
  }

  if (!compatibleBinaries.has(activeBinarySet)) {
    return isolate(
      "BINARY_INCOMPATIBLE",
      "serving binary set does not match active schema binary set",
    );
  }

  try {
    await verifyExactCatalog(executor, engineVersion, loadMigrations(), MIGRATIONS[1]!.totalSteps);
  } catch {
    return isolate("SCHEMA_MIGRATIONS_INVALID", "could not verify the activated catalog");
  }
  return {
    status: "ready",
    engine,
    engineVersion,
    schemaVersion: expectedSchemaVersion,
    storageGeneration: expectedGeneration,
    compatibleBinarySet: activeBinarySet,
    durability: {
      innodbFlushLogAtTrxCommit: 1,
      logBinEnabled,
      syncBinlog,
      mysqlRedoLogEnabled,
    },
  };
}
