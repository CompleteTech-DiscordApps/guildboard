import fs from "node:fs";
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

const catalogs = JSON.parse(
  fs.readFileSync(
    new URL("../../../tests/verification/fixtures/t5-show-create.json", import.meta.url),
    "utf8",
  ),
) as Record<string, Record<1 | 2, Record<string, string>>>;
const GEN = "0123456789abcdef0123456789abcdef";

interface AdmissionFixture {
  engineVersion: string;
  currentDb: string;
  flushTrx: unknown;
  logBin: unknown;
  syncBinlog: unknown;
  mysqlRedoStatus?: { name: string; value: unknown }[] | "throw";
  installationRow?: Record<string, unknown> | null;
  installationEpoch?: unknown;
  bootstrap?: Record<string, unknown>;
  future?: boolean;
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
      if (sql.includes("information_schema.TABLES"))
        return {
          rows: Object.keys({
            ...catalogs[fixture.engineVersion]![1],
            ...catalogs[fixture.engineVersion]![2],
          }).map((table_name) => ({ table_name, table_type: "BASE TABLE" })),
          affectedRows: 0,
        };
      if (sql.includes("information_schema.")) return { rows: [], affectedRows: 0 };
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
              owner_epoch: sql.includes("owner_epoch")
                ? (fixture.installationEpoch ?? "1")
                : undefined,
              completed_steps: 20,
              phase: "activated",
            },
          ],
          affectedRows: 0,
        };
      }
      if (sql.includes("FROM schema_migrations")) {
        assert.deepEqual(params, []);
        assert.ok(!sql.includes("WHERE"));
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
              ...fixture.bootstrap,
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
            ...(fixture.future ? [{ migration_id: 3 }] : []),
          ],
          affectedRows: 0,
        };
      }
      throw new Error(`unexpected SQL in admission fixture: ${sql}`);
    },
    async executeStatic(sql: string): Promise<ExecuteResult> {
      if (sql === "DO 0") return { rows: [], affectedRows: 0, serverStatus: 2 };
      if (sql === "SET SESSION TRANSACTION ISOLATION LEVEL REPEATABLE READ")
        return { rows: [], affectedRows: 0 };
      if (sql === "SHOW GLOBAL STATUS LIKE 'Innodb_redo_log_enabled'") {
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

      const name = sql.split("\`")[1]!;
      const defs = catalogs[fixture.engineVersion]!;
      return {
        rows: [{ Table: name, "Create Table": defs[2][name] ?? defs[1][name] }],
        affectedRows: 0,
      };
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

test("startup requires an activated 0001 copy with the exact installation epoch", async () => {
  const admit = (installationEpoch: unknown, bootstrap: Record<string, unknown>) =>
    verifyStorageAdmission(
      makeExecutor({
        engineVersion: MYSQL_ENGINE_VERSION,
        currentDb: "guildboard",
        flushTrx: 1,
        logBin: 1,
        syncBinlog: 1,
        installationEpoch,
        bootstrap,
      }),
      {
        expectedDatabase: "guildboard",
        expectedGeneration: GEN,
        expectedSchemaVersion: 2,
        compatibleBinarySet: ["schema-v2"],
      },
    );
  assert.equal((await admit("1", { phase: "contracted" })).status, "isolated");
  assert.equal((await admit(1, {})).status, "isolated");
  const epoch = 9007199254740992n;
  assert.equal((await admit(epoch, { owner_epoch: String(epoch + 1n) })).status, "isolated");
  assert.equal((await admit(epoch, { owner_epoch: String(epoch) })).status, "ready");
});

test("stale binaries and unknown later journal entries stay isolated", async () => {
  const fixture = {
    engineVersion: MYSQL_ENGINE_VERSION,
    currentDb: "guildboard",
    flushTrx: 1,
    logBin: 1,
    syncBinlog: 1,
  };
  for (const expectedSchemaVersion of [1, 2] as const) {
    const result = await verifyStorageAdmission(
      makeExecutor({ ...fixture, future: expectedSchemaVersion === 2 }),
      {
        expectedDatabase: "guildboard",
        expectedGeneration: GEN,
        expectedSchemaVersion,
        compatibleBinarySet: ["schema-v1", "schema-v2"],
      },
    );
    assert.equal(result.status, "isolated");
  }
});

for (const expectedSchemaVersion of [1, 2] as const) {
  test(`schema v${expectedSchemaVersion} rejects malformed admission requests before SQL`, async (t) => {
    const query = t.mock.fn(async () => ({ rows: [], affectedRows: 0 }));
    const executor = { execute: query, executeStatic: query, async close() {} };
    const binary = `schema-v${expectedSchemaVersion}`;
    const request = {
      expectedDatabase: "guildboard",
      expectedGeneration: GEN,
      expectedSchemaVersion,
      compatibleBinarySet: [binary],
    };
    for (const invalid of [
      ...[`${binary}0`, null, undefined, [], [binary, 1], Array(1), { length: 1 }].map(
        (compatibleBinarySet) => ({ ...request, compatibleBinarySet }),
      ),
      { ...request, expectedGeneration: [GEN] },
      { ...request, expectedDatabase: null },
      null,
    ]) {
      const result = await verifyStorageAdmission(executor, invalid as typeof request);
      assert.equal(result.status, "isolated");
      assert.equal(result.reason, "INVALID_REQUEST");
    }
    assert.equal(query.mock.callCount(), 0);
  });
}

function snapshotFixture() {
  const executor = makeExecutor({
    engineVersion: MYSQL_ENGINE_VERSION,
    currentDb: "guildboard",
    flushTrx: 1,
    logBin: 1,
    syncBinlog: 1,
  });
  const request = {
    expectedDatabase: "guildboard",
    expectedGeneration: GEN,
    expectedSchemaVersion: 2 as 1 | 2,
    compatibleBinarySet: [MIGRATION_0001_BINARY_SET, MIGRATION_0002_BINARY_SET],
  };
  return { executor, request };
}

for (const version of [1, 2] as const) {
  test(`schema v${version} isolates before reads if session isolation cannot be set`, async () => {
    const { executor, request } = snapshotFixture();
    request.expectedSchemaVersion = version;
    const statements: string[] = [];
    executor.execute = executor.executeStatic = async (sql) => {
      statements.push(sql);
      if (sql === "DO 0") return { rows: [], affectedRows: 0, serverStatus: 2 };
      throw new Error("setting rejected");
    };
    const result = await verifyStorageAdmission(executor, request);
    assert.equal(result.status, "isolated");
    assert.equal(result.reason, "UNSAFE_SESSION");
    assert.deepEqual(statements, [
      "DO 0",
      "SET SESSION TRANSACTION ISOLATION LEVEL REPEATABLE READ",
    ]);
  });

  test(`schema v${version} requires idle autocommit before any admission reads`, async () => {
    for (const status of [0, 3, 0x2002, -1, 2.5, 0x10002, undefined, "error"] as const) {
      const { executor, request } = snapshotFixture();
      request.expectedSchemaVersion = version;
      const statements: string[] = [];
      executor.execute = executor.executeStatic = async (sql) => {
        statements.push(sql);
        if (status === "error") throw new Error("probe failed");
        const result = { rows: [], affectedRows: 0 };
        return status === undefined ? result : { ...result, serverStatus: status };
      };
      const result = await verifyStorageAdmission(executor, request);
      assert.equal(result.status, "isolated");
      assert.equal(result.reason, "UNSAFE_SESSION");
      assert.deepEqual(statements, ["DO 0"]);
    }
  });
}

test("admission snapshots the database before preflight", async () => {
  const { executor, request } = snapshotFixture();
  request.expectedDatabase = "other";
  request.expectedSchemaVersion = 1;
  const pending = verifyStorageAdmission(executor, request);
  request.expectedDatabase = "guildboard";
  request.expectedGeneration = "a".repeat(32);
  request.expectedSchemaVersion = 2;
  const result = await pending;
  assert.equal(result.status, "isolated");
  assert.equal(result.reason, "DATABASE_MISMATCH");
});

test("admission snapshots the schema before selecting the journal", async () => {
  const { executor, request } = snapshotFixture();
  const pending = verifyStorageAdmission(executor, request);
  request.expectedSchemaVersion = 1;
  request.compatibleBinarySet.length = 0;
  const result = await pending;
  assert.equal(result.status, "ready");
  assert.equal(result.schemaVersion, 2);
});

test("admission returns the snapshot version after catalog verification", async () => {
  const { executor, request } = snapshotFixture();
  const { executeStatic } = executor;
  executor.executeStatic = async (sql) => {
    if (sql.startsWith("SHOW CREATE")) request.expectedSchemaVersion = 1;
    return executeStatic(sql);
  };
  const result = await verifyStorageAdmission(executor, request);
  assert.equal(request.expectedSchemaVersion, 1);
  assert.equal(result.status, "ready");
  assert.equal(result.schemaVersion, 2);
  assert.equal(result.compatibleBinarySet, MIGRATION_0002_BINARY_SET);
});
