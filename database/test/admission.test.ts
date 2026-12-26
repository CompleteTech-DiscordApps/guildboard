import assert from "node:assert/strict";
import { test } from "node:test";
import {
  MARIADB_ENGINE_VERSION,
  MIGRATION_0001_BINARY_SET,
  MIGRATION_0001_DIGEST,
  MIGRATION_0002_BINARY_SET,
  MIGRATION_0002_DIGEST,
  MYSQL_ENGINE_VERSION,
  verifyStorageAdmission,
  type ExecuteResult,
  type SqlExecutor,
  type SqlParameter,
} from "../src/index.js";

const GEN = "0123456789abcdef0123456789abcdef";

interface AdmissionFixture {
  engineVersion: string;
  currentDb: string;
  flushTrx: unknown;
  logBin: unknown;
  syncBinlog: unknown;
  mysqlRedoStatus?: { name: string; value: unknown }[] | "throw";
  installationRow?: Record<string, unknown> | null;
  migrationRows?: Record<string, unknown>[] | "throw";
}

function makeExecutor(fixture: AdmissionFixture): SqlExecutor {
  return {
    async execute(sql: string, params: readonly SqlParameter[] = []): Promise<ExecuteResult> {
      if (sql.includes("@@global.innodb_flush_log_at_trx_commit")) {
        return {
          rows: [
            {
              engine_version: fixture.engineVersion,
              current_db: fixture.currentDb,
              flush_trx: fixture.flushTrx,
              log_bin: fixture.logBin,
              sync_binlog: fixture.syncBinlog,
            },
          ],
          affectedRows: 0,
        };
      }
      if (sql.startsWith("SHOW GLOBAL STATUS LIKE ?")) {
        assert.deepEqual(params, ["Innodb_redo_log_enabled"]);
        if (fixture.mysqlRedoStatus === "throw") {
          throw new Error("access denied");
        }
        const entries = fixture.mysqlRedoStatus ?? [
          { name: "Innodb_redo_log_enabled", value: "ON" },
        ];
        return {
          rows: entries.map((e) => ({ Variable_name: e.name, Value: e.value })),
          affectedRows: 0,
        };
      }
      if (sql.includes("FROM schema_installation")) {
        if (fixture.installationRow === null) {
          return { rows: [], affectedRows: 0 };
        }
        return {
          rows: [
            fixture.installationRow ?? {
              migration_id: 1,
              source_version: 0,
              target_version: 1,
              migration_digest: MIGRATION_0001_DIGEST,
              storage_generation: GEN.toUpperCase(),
              compatible_binary_set: MIGRATION_0001_BINARY_SET,
              completed_steps: 20,
              phase: "activated",
            },
          ],
          affectedRows: 0,
        };
      }
      if (sql.includes("FROM schema_migrations")) {
        if (fixture.migrationRows === "throw") {
          throw new Error("table missing");
        }
        return {
          rows: fixture.migrationRows ?? [
            {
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
            },
            {
              migration_id: 2,
              source_version: 1,
              target_version: 2,
              migration_digest: MIGRATION_0002_DIGEST,
              storage_generation: GEN.toUpperCase(),
              compatible_binary_set: MIGRATION_0002_BINARY_SET,
              owner_epoch: "2",
              completed_steps: 11,
              total_steps: 11,
              phase: "activated",
            },
          ],
          affectedRows: 0,
        };
      }
      throw new Error(`unexpected SQL in admission fixture: ${sql}`);
    },
    async executeStatic(): Promise<ExecuteResult> {
      throw new Error("verifyStorageAdmission must not invoke executeStatic");
    },
    async close(): Promise<void> {},
  };
}

test("verifyStorageAdmission admits MySQL 8.4.11 with durable settings, redo ON, and activated v2 journal", async () => {
  const res = await verifyStorageAdmission(
    makeExecutor({
      engineVersion: MYSQL_ENGINE_VERSION,
      currentDb: "guildboard",
      flushTrx: "1",
      logBin: "1",
      syncBinlog: "1",
    }),
    {
      expectedDatabase: "guildboard",
      expectedGeneration: GEN,
      expectedSchemaVersion: 2,
      compatibleBinarySet: ["schema-v2"],
    },
  );
  assert.equal(res.status, "ready");
  assert.equal(res.engine, "mysql");
  assert.equal(res.durability.innodbFlushLogAtTrxCommit, 1);
  assert.equal(res.durability.logBinEnabled, true);
  assert.equal(res.durability.syncBinlog, 1);
  assert.equal(res.durability.mysqlRedoLogEnabled, "ON");
});

test("verifyStorageAdmission admits log_bin disabled with innodb_flush_log_at_trx_commit=1 even when sync_binlog=0", async () => {
  const res = await verifyStorageAdmission(
    makeExecutor({
      engineVersion: MARIADB_ENGINE_VERSION,
      currentDb: "guildboard",
      flushTrx: "1",
      logBin: "0",
      syncBinlog: "0",
    }),
    {
      expectedDatabase: "guildboard",
      expectedGeneration: GEN,
      expectedSchemaVersion: 2,
      compatibleBinarySet: ["schema-v2"],
    },
  );
  assert.equal(res.status, "ready");
  assert.equal(res.engine, "mariadb");
  assert.equal(res.durability.logBinEnabled, false);
  assert.equal(res.durability.mysqlRedoLogEnabled, "not_applicable");
});

test("verifyStorageAdmission isolates on unsafe innodb_flush_log_at_trx_commit or sync_binlog with log_bin enabled", async () => {
  for (const flushTrx of ["0", "2", null, undefined]) {
    const res = await verifyStorageAdmission(
      makeExecutor({
        engineVersion: MYSQL_ENGINE_VERSION,
        currentDb: "guildboard",
        flushTrx,
        logBin: "0",
        syncBinlog: "1",
      }),
      {
        expectedDatabase: "guildboard",
        expectedGeneration: GEN,
        expectedSchemaVersion: 2,
        compatibleBinarySet: ["schema-v2"],
      },
    );
    assert.equal(res.status, "isolated");
    assert.equal(res.reason, "UNSAFE_INNODB_FLUSH");
  }

  for (const syncBinlog of ["0", "2", null, undefined]) {
    const res = await verifyStorageAdmission(
      makeExecutor({
        engineVersion: MARIADB_ENGINE_VERSION,
        currentDb: "guildboard",
        flushTrx: "1",
        logBin: "1",
        syncBinlog,
      }),
      {
        expectedDatabase: "guildboard",
        expectedGeneration: GEN,
        expectedSchemaVersion: 2,
        compatibleBinarySet: ["schema-v2"],
      },
    );
    assert.equal(res.status, "isolated");
    assert.equal(res.reason, "UNSAFE_SYNC_BINLOG");
  }
});

test("verifyStorageAdmission isolates MySQL when Innodb_redo_log_enabled is OFF, missing, or unreadable even with passing flush/sync", async () => {
  const cases: Array<{ name: string; value: unknown }[] | "throw"> = [
    [{ name: "Innodb_redo_log_enabled", value: "OFF" }],
    [],
    [{ name: "Innodb_redo_log_enabled", value: null }],
    "throw",
  ];
  for (const mysqlRedoStatus of cases) {
    const res = await verifyStorageAdmission(
      makeExecutor({
        engineVersion: MYSQL_ENGINE_VERSION,
        currentDb: "guildboard",
        flushTrx: "1",
        logBin: "1",
        syncBinlog: "1",
        mysqlRedoStatus,
      }),
      {
        expectedDatabase: "guildboard",
        expectedGeneration: GEN,
        expectedSchemaVersion: 2,
        compatibleBinarySet: ["schema-v2"],
      },
    );
    assert.equal(res.status, "isolated");
    assert.equal(res.reason, "MYSQL_REDO_DISABLED_OR_UNVERIFIABLE");
  }
});

test("verifyStorageAdmission isolates on unsupported engine, wrong generation, digest mismatch, incomplete phase, or binary mismatch", async () => {
  const baseRequest = {
    expectedDatabase: "guildboard",
    expectedGeneration: GEN,
    expectedSchemaVersion: 2 as const,
    compatibleBinarySet: ["schema-v2"],
  };

  const unsupported = await verifyStorageAdmission(
    makeExecutor({
      engineVersion: "8.4.7",
      currentDb: "guildboard",
      flushTrx: "1",
      logBin: "1",
      syncBinlog: "1",
    }),
    baseRequest,
  );
  assert.equal(unsupported.status, "isolated");
  assert.equal(unsupported.reason, "UNSUPPORTED_ENGINE");

  const wrongGen = await verifyStorageAdmission(
    makeExecutor({
      engineVersion: MYSQL_ENGINE_VERSION,
      currentDb: "guildboard",
      flushTrx: "1",
      logBin: "1",
      syncBinlog: "1",
    }),
    { ...baseRequest, expectedGeneration: "ff".repeat(16) },
  );
  assert.equal(wrongGen.status, "isolated");
  assert.equal(wrongGen.reason, "GENERATION_MISMATCH");

  const badDigest = await verifyStorageAdmission(
    makeExecutor({
      engineVersion: MYSQL_ENGINE_VERSION,
      currentDb: "guildboard",
      flushTrx: "1",
      logBin: "1",
      syncBinlog: "1",
      migrationRows: [
        {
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
        },
        {
          migration_id: 2,
          source_version: 1,
          target_version: 2,
          migration_digest: "AA".repeat(32),
          storage_generation: GEN.toUpperCase(),
          compatible_binary_set: MIGRATION_0002_BINARY_SET,
          owner_epoch: "1",
          completed_steps: 11,
          total_steps: 11,
          phase: "activated",
        },
      ],
    }),
    baseRequest,
  );
  assert.equal(badDigest.status, "isolated");
  assert.equal(badDigest.reason, "MIGRATION_DIGEST_MISMATCH");

  const unactivated = await verifyStorageAdmission(
    makeExecutor({
      engineVersion: MYSQL_ENGINE_VERSION,
      currentDb: "guildboard",
      flushTrx: "1",
      logBin: "1",
      syncBinlog: "1",
      migrationRows: [
        {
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
        },
        {
          migration_id: 2,
          source_version: 1,
          target_version: 2,
          migration_digest: MIGRATION_0002_DIGEST,
          storage_generation: GEN.toUpperCase(),
          compatible_binary_set: MIGRATION_0002_BINARY_SET,
          owner_epoch: "1",
          completed_steps: 11,
          total_steps: 11,
          phase: "verified",
        },
      ],
    }),
    baseRequest,
  );
  assert.equal(unactivated.status, "isolated");
  assert.equal(unactivated.reason, "MIGRATION_INCOMPLETE");

  const incompatible = await verifyStorageAdmission(
    makeExecutor({
      engineVersion: MYSQL_ENGINE_VERSION,
      currentDb: "guildboard",
      flushTrx: "1",
      logBin: "1",
      syncBinlog: "1",
    }),
    { ...baseRequest, compatibleBinarySet: ["schema-v1"] },
  );
  assert.equal(incompatible.status, "isolated");
  assert.equal(incompatible.reason, "BINARY_INCOMPATIBLE");
});
