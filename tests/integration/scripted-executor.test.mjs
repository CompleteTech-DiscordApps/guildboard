import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { stripTypeScriptTypes } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { test } from "node:test";
import {
  createScriptedExecutor,
  ScriptedExecutorError,
} from "../support/scripted-executor.mjs";

const repoRoot = fileURLToPath(new URL("../../", import.meta.url));
const outputDirectory = mkdtempSync(path.join(tmpdir(), "guildboard-scripted-sql-"));
test.after(() => rmSync(outputDirectory, { recursive: true, force: true }));
writeFileSync(path.join(outputDirectory, "package.json"), '{"type":"module"}\n');
for (const sourceName of ["counters", "errors", "migrations", "runner"]) {
  const sourcePath = path.join(repoRoot, "database", "src", `${sourceName}.ts`);
  const source = readFileSync(sourcePath, "utf8");
  const compiled = stripTypeScriptTypes(source, { mode: "strip", sourceUrl: sourcePath });
  writeFileSync(path.join(outputDirectory, `${sourceName}.js`), compiled);
}
const { prepareStorageSession } = await import(
  pathToFileURL(path.join(outputDirectory, "runner.js")).href
);

test("prepared and static scripts compare ordered values and return detached rows", async () => {
  const bytes = new Uint8Array([8, 9, 10]);
  const sourceRow = { counter: 18446744073709551615n, payload: Buffer.from([2, 3]) };
  const executor = createScriptedExecutor({
    prepared: [
      {
        sql: "SELECT ? AS counter, ? AS payload",
        params: [18446744073709551615n, bytes.subarray(1)],
        result: { rows: [sourceRow], affectedRows: 0 },
      },
    ],
    static: [{ sql: "DO 0", result: { rows: [], affectedRows: 0, serverStatus: 2 } }],
  });

  bytes[1] = 0;
  const prepared = await executor.execute("SELECT ? AS counter, ? AS payload", [
    18446744073709551615n,
    Buffer.from([9, 10]),
  ]);
  const status = await executor.executeStatic("DO 0");
  prepared.rows[0].payload[0] = 99;
  sourceRow.counter = 0n;

  assert.equal(prepared.rows[0].counter, 18446744073709551615n);
  assert.deepEqual([...prepared.rows[0].payload], [99, 3]);
  assert.deepEqual([...sourceRow.payload], [2, 3]);
  assert.equal(status.serverStatus, 2);
  assert.deepEqual(executor.remaining(), { prepared: 0, static: 0 });
  await executor.close();
});

test("mismatch and extra calls fail without exposing SQL or parameter values", async () => {
  const secretSql = "SELECT 'synthetic-private-sql'";
  const secretParam = "synthetic-private-param";
  const executor = createScriptedExecutor({
    prepared: [{ sql: secretSql, params: [secretParam], result: { rows: [], affectedRows: 0 } }],
  });

  await assert.rejects(
    executor.execute(`${secretSql} `, [secretParam]),
    (error) => {
      assert.equal(error.code, "SCRIPT_MISMATCH");
      assert.equal(error.message.includes(secretSql), false);
      assert.equal(error.message.includes(secretParam), false);
      return true;
    },
  );
  await executor.execute(secretSql, [secretParam]);
  await assert.rejects(executor.execute("unexpected query", []), {
    code: "UNEXPECTED_CALL",
    message: "Unexpected prepared SQL call",
  });
  await executor.close();
});

test("close detects an early end and then rejects further calls", async () => {
  const executor = createScriptedExecutor({
    static: [{ sql: "DO 0", result: { rows: [], affectedRows: 0 } }],
  });

  await assert.rejects(executor.close(), {
    name: "ScriptedExecutorError",
    code: "SCRIPT_REMAINDER",
  });
  await assert.rejects(executor.executeStatic("DO 0"), {
    code: "CLOSED",
    message: "SQL executor is closed",
  });
});

test("real prepareStorageSession succeeds on independent concurrent sessions", async () => {
  const makeSession = () => createScriptedExecutor({
    static: [
      { sql: "DO 0", result: { rows: [], affectedRows: 0, serverStatus: 2 } },
      {
        sql: "SET SESSION TRANSACTION ISOLATION LEVEL REPEATABLE READ",
        result: { rows: [], affectedRows: 0 },
      },
    ],
  });
  const first = makeSession();
  const second = makeSession();

  await Promise.all([prepareStorageSession(first), prepareStorageSession(second)]);
  await Promise.all([first.close(), second.close()]);
});

test("real prepareStorageSession fails closed when its intermediate setup step fails", async () => {
  const executor = createScriptedExecutor({
    static: [
      { sql: "DO 0", result: { rows: [], affectedRows: 0, serverStatus: 2 } },
      {
        sql: "SET SESSION TRANSACTION ISOLATION LEVEL REPEATABLE READ",
        error: new Error("synthetic interruption"),
      },
    ],
  });

  await assert.rejects(prepareStorageSession(executor), {
    name: "MigrationFencedError",
    code: "PREFLIGHT_FAILED",
  });
  assert.deepEqual(executor.remaining(), { prepared: 0, static: 0 });
  await executor.close();
});

test("unexpected parameter mismatch leaves its prepared step available for retry", async () => {
  const executor = createScriptedExecutor({
    prepared: [{ sql: "SELECT ?", params: [12n], result: { rows: [], affectedRows: 0 } }],
  });
  await assert.rejects(executor.execute("SELECT ?", [13n]), ScriptedExecutorError);
  assert.deepEqual(executor.remaining(), { prepared: 1, static: 0 });
  await executor.execute("SELECT ?", [12n]);
  await executor.close();
});
