import assert from "node:assert/strict";
import test from "node:test";
import { createFixtureSqlSavepoints } from "../support/fixture-sql-savepoints.mjs";

test("savepoints restore staged rows and replacement invalidates later points", (t) => {
  const connection = createFixtureSqlSavepoints({ maxSavepoints: 3 });
  t.after(() => connection.dispose());

  connection.stage("row-a", "base");
  connection.savepoint("first");
  connection.stage("row-a", "changed");
  connection.stage("row-b", "added");
  connection.savepoint("second");
  connection.stage("row-a", "latest");
  connection.savepoint("third");

  connection.stage("row-b", "after-third");
  connection.savepoint("second");
  assert.deepEqual(connection.savepointNames(), ["first", "second"]);
  connection.rollbackTo("second");
  assert.deepEqual(connection.readStaged(), { "row-a": "latest", "row-b": "after-third" });
  assert.throws(() => connection.rollbackTo("third"), /Unknown savepoint/);
  assert.deepEqual(connection.readCommitted(), {});
});

test("rollback to a point keeps it, release does not commit, and full rollback clears staging", (t) => {
  const connection = createFixtureSqlSavepoints();
  t.after(() => connection.dispose());

  connection.stage("durable", "old");
  connection.commit();
  connection.begin();
  connection.stage("durable", "new");
  connection.savepoint("keep");
  connection.stage("temporary", "value");
  connection.release("keep");

  assert.deepEqual(connection.readCommitted(), { durable: "old" });
  assert.deepEqual(connection.readStaged(), { durable: "new", temporary: "value" });
  connection.rollback();
  assert.deepEqual(connection.readStaged(), {});
  assert.deepEqual(connection.readCommitted(), { durable: "old" });
  assert.deepEqual(connection.callTrace(), [
    "stage:durable",
    "commit:ok",
    "begin",
    "stage:durable",
    "savepoint:keep",
    "stage:temporary",
    "release:keep",
    "rollback",
  ]);
});

test("failed commit leaves committed observer unchanged and can be rolled back", (t) => {
  const connection = createFixtureSqlSavepoints({ failCommit: true });
  t.after(() => connection.dispose());
  connection.stage("row", "uncommitted");

  assert.throws(() => connection.commit(), /Synthetic commit failure/);
  assert.deepEqual(connection.readCommitted(), {});
  assert.deepEqual(connection.readStaged(), { row: "uncommitted" });
  connection.rollback();
  assert.deepEqual(connection.readStaged(), {});
  assert.deepEqual(connection.callTrace(), ["stage:row", "commit:failed", "rollback"]);
});

test("commit publishes staged row changes while retaining untouched committed rows", (t) => {
  const connection = createFixtureSqlSavepoints();
  t.after(() => connection.dispose());
  connection.stage("existing", "before");
  connection.commit();
  connection.begin();
  connection.stage("existing", "after");
  connection.stage("additional", "value");
  connection.commit();

  assert.deepEqual(connection.readCommitted(), { existing: "after", additional: "value" });
  assert.deepEqual(connection.readStaged(), {});
});

test("limits and invalid operations fail without mutating fixture state", (t) => {
  const connection = createFixtureSqlSavepoints({ maxSavepoints: 1, maxRows: 1 });
  t.after(() => connection.dispose());
  connection.stage("one", "1");
  connection.savepoint("only");
  const trace = connection.callTrace();

  assert.throws(() => connection.stage("two", "2"), /row limit/);
  assert.throws(() => connection.savepoint("second"), /savepoint limit/);
  assert.throws(() => connection.savepoint(""), TypeError);
  assert.throws(() => connection.release("missing"), /Unknown savepoint/);
  assert.deepEqual(connection.callTrace(), trace);
  assert.deepEqual(connection.readStaged(), { one: "1" });
  assert.deepEqual(connection.savepointNames(), ["only"]);
});

test("disposed connection rejects operations and preserves only its committed observer", (t) => {
  const connection = createFixtureSqlSavepoints();
  t.after(() => connection.dispose());
  connection.stage("kept", "committed");
  connection.commit();
  connection.begin();
  connection.stage("lost", "staged");
  connection.dispose();

  assert.equal(connection.isDisposed(), true);
  assert.deepEqual(connection.readCommitted(), { kept: "committed" });
  assert.deepEqual(connection.readStaged(), {});
  assert.throws(() => connection.begin(), /disposed/);
  assert.throws(() => connection.stage("later", "value"), /disposed/);
  assert.deepEqual(connection.callTrace().slice(-2), ["stage:lost", "dispose"]);
});

test("parallel fixture instances isolate transactions, observers, traces and teardown", { concurrency: true }, async (t) => {
  const first = createFixtureSqlSavepoints();
  const second = createFixtureSqlSavepoints();
  t.after(() => first.dispose());
  t.after(() => second.dispose());

  await Promise.all([
    (async () => {
      first.stage("same", "first");
      first.savepoint("p");
      first.commit();
    })(),
    (async () => {
      second.stage("same", "second");
      second.rollback();
    })(),
  ]);

  assert.deepEqual(first.readCommitted(), { same: "first" });
  assert.deepEqual(second.readCommitted(), {});
  assert.deepEqual(first.callTrace(), ["stage:same", "savepoint:p", "commit:ok"]);
  assert.deepEqual(second.callTrace(), ["stage:same", "rollback"]);
});
