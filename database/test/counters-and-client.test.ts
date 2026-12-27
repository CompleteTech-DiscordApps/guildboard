import assert from "node:assert/strict";
import { test } from "node:test";
import {
  checkedIncrementUint64,
  formatUint64,
  MAX_UINT64,
  Mysql2DatabaseSession,
  parseUint64,
  PreparedStatementError,
  Uint64Error,
} from "../src/index.js";

test("parseUint64 and checkedIncrementUint64 preserve lossless unsigned 64-bit decimal counters", () => {
  assert.equal(parseUint64("0"), 0n);
  assert.equal(parseUint64("9007199254740992"), 9007199254740992n);
  assert.equal(parseUint64("9007199254740993"), 9007199254740993n);
  assert.equal(parseUint64("18446744073709551615"), MAX_UINT64);
  assert.equal(formatUint64(MAX_UINT64), "18446744073709551615");
  assert.equal(checkedIncrementUint64(9007199254740992n), 9007199254740993n);

  // Reject JavaScript numbers (precision loss risk above 2^53 - 1), leading zeros, signs, overflow.
  for (const invalid of [
    0,
    42,
    9007199254740992,
    -1n,
    MAX_UINT64 + 1n,
    "",
    "01",
    "-1",
    "+1",
    " 1",
    "1 ",
    "18446744073709551616",
    null,
    undefined,
  ]) {
    assert.throws(
      () => parseUint64(invalid, "revision"),
      (err: unknown) => err instanceof Uint64Error,
      `expected ${String(invalid)} to fail parseUint64`,
    );
  }

  assert.throws(
    () => checkedIncrementUint64(MAX_UINT64, "owner_epoch"),
    (err: unknown) => err instanceof Uint64Error && err.code === "UINT64_EXHAUSTED",
  );
});

test("Mysql2DatabaseSession routes all value-bearing queries exclusively to execute() and rejects multi-statement SQL", async () => {
  const executeCalls: Array<{ sql: string; values: unknown }> = [];
  const queryCalls: string[] = [];

  const fakeConn = {
    async execute(sql: string, values?: readonly (string | number | Buffer | null)[]) {
      executeCalls.push({ sql, values });
      return [[{ owner_epoch: "18446744073709551615" }], []] as unknown as [never, unknown];
    },
    async query(sql: string) {
      queryCalls.push(sql);
      return [{ affectedRows: 0 }, []] as unknown as [never, unknown];
    },
    async end() {},
  };

  const session = new Mysql2DatabaseSession(fakeConn);

  const res = await session.execute(
    "SELECT owner_epoch FROM schema_migrations WHERE migration_id = ? AND owner_epoch = ?",
    [2, 9007199254740993n],
  );
  assert.equal(executeCalls.length, 1);
  assert.equal(queryCalls.length, 0);
  assert.deepEqual(executeCalls[0]?.values, [2, "9007199254740993"]);
  assert.equal(parseUint64(res.rows[0]?.owner_epoch), MAX_UINT64);

  // executeStatic refuses placeholders so query() can never interpolate values.
  await assert.rejects(
    () => session.executeStatic("SELECT * FROM guilds WHERE guild_id = ?"),
    (err: unknown) =>
      err instanceof PreparedStatementError && err.code === "PLACEHOLDERS_REQUIRE_EXECUTE",
  );

  // Both execute() and executeStatic() reject semicolons / multiple statements.
  await assert.rejects(
    () => session.execute("SELECT 1; DROP TABLE guilds", []),
    (err: unknown) =>
      err instanceof PreparedStatementError && err.code === "MULTIPLE_STATEMENTS_FORBIDDEN",
  );
  await assert.rejects(
    () => session.executeStatic("SET NAMES ascii; SELECT 1"),
    (err: unknown) =>
      err instanceof PreparedStatementError && err.code === "MULTIPLE_STATEMENTS_FORBIDDEN",
  );

  await session.executeStatic("SET NAMES ascii COLLATE ascii_bin");
  assert.deepEqual(queryCalls, ["SET NAMES ascii COLLATE ascii_bin"]);
  await session.close();
});
