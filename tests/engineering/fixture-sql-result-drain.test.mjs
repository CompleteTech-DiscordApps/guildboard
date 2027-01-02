import assert from "node:assert/strict";
import test from "node:test";

import { createFixtureSqlResultDrain } from "../support/fixture-sql-result-drain.mjs";

test("drains an empty first set before reading rows from the next set", () => {
  const connection = createFixtureSqlResultDrain({ resultSets: [[], [["one"], ["two"]]] });

  assert.equal(connection.readRow(), undefined);
  assert.equal(connection.observe().currentSetExhausted, true);
  assert.equal(connection.nextResult(), true);
  assert.deepEqual(connection.readRow(), ["one"]);
  assert.deepEqual(connection.readRow(), ["two"]);
  assert.equal(connection.readRow(), undefined);
  assert.equal(connection.nextResult(), false);
  assert.deepEqual(connection.returnForReuse(), { reusable: true, hasUnreadResults: false });
});

test("reports early return with unread results and supports explicit discard", () => {
  const connection = createFixtureSqlResultDrain({ resultSets: [[["first"]], [["later"]]] });

  assert.deepEqual(connection.readRow(), ["first"]);
  assert.deepEqual(connection.returnForReuse(), { reusable: false, hasUnreadResults: true });
  assert.equal(connection.observe().returned, true);
  assert.equal(connection.discard(), true);
  assert.equal(connection.discard(), false);
  assert.equal(connection.observe().discarded, true);
  assert.throws(() => connection.readRow(), /discarded/);
});

test("records an injected failure advancing after the last row and permits cleanup", () => {
  const connection = createFixtureSqlResultDrain({
    resultSets: [[["last"]], []],
    failAdvanceAt: 1,
  });

  assert.deepEqual(connection.readRow(), ["last"]);
  assert.throws(() => connection.nextResult(), /Scripted result advance failure/);
  assert.equal(connection.observe().failed, true);
  assert.equal(connection.observe().hasUnreadResults, false);
  assert.equal(connection.discard(), true);
  assert.equal(connection.discard(), false);
});

test("refuses to advance before explicit row exhaustion", () => {
  const connection = createFixtureSqlResultDrain({ resultSets: [[["row"]], [["next"]]] });

  assert.throws(() => connection.nextResult(), /not exhausted/);
  assert.deepEqual(connection.readRow(), ["row"]);
  assert.equal(connection.nextResult(), true);
});

test("keeps independent connections isolated and allows a later clean checkout", () => {
  const dirty = createFixtureSqlResultDrain({ resultSets: [[["unread"]], []] });
  const clean = createFixtureSqlResultDrain({ resultSets: [[["fresh"]]] });

  assert.deepEqual(dirty.returnForReuse(), { reusable: false, hasUnreadResults: true });
  assert.deepEqual(clean.readRow(), ["fresh"]);
  assert.equal(clean.nextResult(), false);
  assert.deepEqual(clean.returnForReuse(), { reusable: true, hasUnreadResults: false });
  assert.equal(dirty.observe().hasUnreadResults, true);
  assert.equal(clean.observe().hasUnreadResults, false);
});

test("isolates binary and nested cells across checkouts from one script", () => {
  const makeRow = () => [Buffer.from([7]), { items: [{ count: 1, data: Buffer.from([8]) }] }];
  const original = makeRow();
  const resultSets = [[original]];
  const first = createFixtureSqlResultDrain({ resultSets });
  const second = createFixtureSqlResultDrain({ resultSets });

  const row = first.readRow();
  assert.ok(Object.isFrozen(row));
  assert.ok(Buffer.isBuffer(row[0]));
  assert.ok(Buffer.isBuffer(row[1].items[0].data));
  row[0][0] = 9;
  row[1].items[0].count++;
  row[1].items[0].data[0] = 0;
  row[1].items.push(null);
  first.discard();

  assert.deepEqual(second.readRow(), makeRow());
  assert.deepEqual(resultSets, [[makeRow()]]);
  assert.deepEqual(createFixtureSqlResultDrain({ resultSets }).readRow(), makeRow());
  assert.ok(row[0].buffer !== original[0].buffer, "Buffer shares storage with the script");
});

test("snapshots nested data in later sets when the connection is created", () => {
  const cell = Object.create(null);
  cell.bytes = new Uint8Array([3]);
  cell.self = cell;
  const connection = createFixtureSqlResultDrain({ resultSets: [[], [[cell]]] });
  cell.bytes[0] = 4;

  assert.equal(connection.nextResult(), true);
  const [snapshot] = connection.readRow();
  assert.deepEqual(snapshot.bytes, new Uint8Array([3]));
  assert.equal(snapshot.self, snapshot);
  assert.equal(Object.getPrototypeOf(snapshot), null);
});

test("rejects unsupported cells at construction", () => {
  for (const cell of [new Map(), () => {}, { items: [new Set()] }]) {
    assert.throws(
      () => createFixtureSqlResultDrain({ resultSets: [[[cell]]] }),
      /Unsupported fixture result cell/,
    );
  }
});

test("rejects row and nested accessors without invoking them", () => {
  const getter = { get: () => assert.fail("getter ran") };
  const nested = Object.defineProperty({}, "data", getter);
  const row = Object.defineProperty([], "0", getter);
  for (const input of [[nested], row]) {
    assert.throws(
      () => createFixtureSqlResultDrain({ resultSets: [[input]] }),
      /Unsupported fixture result cell/,
    );
  }
});

test("rejects a missing result set before the connection can be observed", () => {
  assert.throws(
    () => createFixtureSqlResultDrain({ resultSets: Array(1) }),
    /Invalid fixture result set/,
  );
});

test("rejects a missing row that would signal exhaustion before a later row", () => {
  const rows = Array(2);
  rows[1] = ["later"];
  assert.throws(
    () => createFixtureSqlResultDrain({ resultSets: [rows] }),
    /Invalid fixture result row/,
  );
});

test("validates finite scripts and failure transition indexes", () => {
  for (const options of [
    {},
    { resultSets: [] },
    { resultSets: [Array.from({ length: 257 }, () => [])] },
    { resultSets: [[], []], failAdvanceAt: 0 },
    { resultSets: [[], []], failAdvanceAt: 2 },
  ]) {
    assert.throws(() => createFixtureSqlResultDrain(options), /fixture|failAdvanceAt/i);
  }
});
