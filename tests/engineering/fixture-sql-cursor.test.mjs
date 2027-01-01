import assert from "node:assert/strict";
import test from "node:test";

import {
  createFixtureSqlCursor,
  FixtureSqlCursorBusyError,
} from "../support/fixture-sql-cursor.mjs";

test("reads exact page multiples without an extra fetch and distinguishes prefetched from consumed rows", async () => {
  const pages = [];
  const cursor = createFixtureSqlCursor({
    rows: [1, 2, 3, 4],
    pageSize: 2,
    onFetchPage: ({ page, offset, limit }) => pages.push({ page, offset, limit }),
  });

  assert.deepEqual(await Array.fromAsync(cursor), [1, 2, 3, 4]);
  assert.deepEqual(pages, [
    { page: 0, offset: 0, limit: 2 },
    { page: 1, offset: 2, limit: 2 },
  ]);
  assert.equal(cursor.fetchedRows, 4);
  assert.equal(cursor.consumedRows, 4);
  assert.equal(cursor.prefetchedRows, 0);
  assert.equal(cursor.closed, true);
});

test("an empty result closes without requesting a page", async () => {
  let fetches = 0;
  let closes = 0;
  const cursor = createFixtureSqlCursor({
    rows: [],
    onFetchPage: () => { fetches += 1; },
    onClose: () => { closes += 1; },
  });

  assert.deepEqual(await Array.fromAsync(cursor), []);
  assert.equal(fetches, 0);
  assert.equal(closes, 1);
  assert.equal(cursor.closed, true);
});

test("consumer break closes and discards prefetched rows while counting only delivered rows", async () => {
  let closes = 0;
  const cursor = createFixtureSqlCursor({ rows: ["a", "b", "c"], pageSize: 3, onClose: () => { closes += 1; } });
  const received = [];
  for await (const row of cursor) {
    received.push(row);
    break;
  }

  assert.deepEqual(received, ["a"]);
  assert.equal(cursor.fetchedRows, 3);
  assert.equal(cursor.consumedRows, 1);
  assert.equal(cursor.prefetchedRows, 0);
  assert.equal(closes, 1);
});

test("consumer exceptions propagate after iterator cleanup", async () => {
  let closes = 0;
  const cursor = createFixtureSqlCursor({ rows: [1, 2], onClose: () => { closes += 1; } });
  const failure = new Error("consumer stopped");

  await assert.rejects(async () => {
    for await (const row of cursor) {
      assert.equal(row, 1);
      throw failure;
    }
  }, (error) => error === failure);
  assert.equal(cursor.consumedRows, 1);
  assert.equal(closes, 1);
  assert.equal(cursor.closed, true);
});

test("exhaustion preserves a lone close failure without aggregating it twice", async () => {
  const closeFailure = new Error("close failed");
  let closes = 0;
  const cursor = createFixtureSqlCursor({
    rows: [],
    onClose: () => { closes += 1; throw closeFailure; },
  });

  await assert.rejects(cursor.next(), (error) => error === closeFailure);
  assert.equal(cursor.closed, true);
  assert.equal(closes, 1);
  await assert.rejects(cursor.dispose(), (error) => error === closeFailure);
  assert.equal(closes, 1);
});

test("early return discards prefetched rows even when close fails", async () => {
  const closeFailure = new Error("close failed");
  let closes = 0;
  const cursor = createFixtureSqlCursor({
    rows: ["a", "b", "c"],
    pageSize: 3,
    onClose: () => { closes += 1; throw closeFailure; },
  });
  assert.deepEqual(await cursor.next(), { done: false, value: "a" });

  await assert.rejects(cursor.return(), (error) => error === closeFailure);
  assert.equal(cursor.closed, true);
  assert.equal(cursor.prefetchedRows, 0);
  assert.equal(closes, 1);
  await assert.rejects(cursor.dispose(), (error) => error === closeFailure);
  assert.equal(cursor.prefetchedRows, 0);
  assert.equal(closes, 1);
});

test("fetch failure stays primary when close also fails", async () => {
  const fetchFailure = new Error("fetch failed");
  const closeFailure = new Error("close failed");
  let closes = 0;
  const cursor = createFixtureSqlCursor({
    rows: [1],
    onFetchPage: () => { throw fetchFailure; },
    onClose: () => { closes += 1; throw closeFailure; },
  });

  await assert.rejects(cursor.next(), (error) => {
    assert.ok(error instanceof AggregateError);
    assert.equal(error.cause, fetchFailure);
    assert.deepEqual(error.errors, [fetchFailure, closeFailure]);
    return true;
  });
  assert.equal(cursor.fetchedRows, 0);
  assert.equal(cursor.consumedRows, 0);
  assert.equal(closes, 1);
  await assert.rejects(cursor.dispose(), (error) => error === closeFailure);
  assert.equal(closes, 1);
});

test("mutating a returned row does not change the input or a later prefetched row", async () => {
  const input = [{ id: 1, nested: { value: "original" } }, { id: 2 }];
  const cursor = createFixtureSqlCursor({ rows: input, pageSize: 2 });
  const first = await cursor.next();
  first.value.nested.value = "changed";
  first.value.extra = true;
  const second = await cursor.next();

  assert.deepEqual(input, [{ id: 1, nested: { value: "original" } }, { id: 2 }]);
  assert.deepEqual(second.value, { id: 2 });
  assert.equal(cursor.consumedRows, 2);
  await cursor.dispose();
});

test("independent cursors keep their pages and counters separate", async () => {
  const left = createFixtureSqlCursor({ rows: ["l1", "l2"], pageSize: 1 });
  const right = createFixtureSqlCursor({ rows: ["r1"], pageSize: 1 });

  assert.deepEqual(await Promise.all([left.next(), right.next()]), [
    { done: false, value: "l1" },
    { done: false, value: "r1" },
  ]);
  assert.equal(left.fetchedRows, 1);
  assert.equal(left.consumedRows, 1);
  assert.equal(right.fetchedRows, 1);
  assert.equal(right.consumedRows, 1);
  await Promise.all([left.dispose(), right.dispose()]);
});

test("overlapping reads fail, and disposal settles a paused page request", async () => {
  let started;
  const startedPromise = new Promise((resolve) => { started = resolve; });
  const cursor = createFixtureSqlCursor({
    rows: [1, 2],
    onFetchPage: ({ signal }) => new Promise((resolve) => {
      started();
      signal.addEventListener("abort", resolve, { once: true });
    }),
  });

  const pending = cursor.next();
  await startedPromise;
  await assert.rejects(cursor.next(), FixtureSqlCursorBusyError);
  const disposed = cursor.dispose();
  assert.deepEqual(await pending, { done: true, value: undefined });
  assert.deepEqual(await disposed, { done: true, value: undefined });
  assert.equal(cursor.fetchedRows, 0);
  assert.equal(cursor.consumedRows, 0);
  assert.equal(cursor.closed, true);
});

test("validates row bounds, page size and hooks before use", () => {
  assert.throws(() => createFixtureSqlCursor({ rows: "not rows" }), TypeError);
  assert.throws(() => createFixtureSqlCursor({ rows: [], pageSize: 0 }), TypeError);
  assert.throws(() => createFixtureSqlCursor({ rows: [], pageSize: 257 }), TypeError);
  assert.throws(() => createFixtureSqlCursor({ rows: [], onFetchPage: true }), TypeError);
  assert.throws(() => createFixtureSqlCursor({ rows: [], onClose: true }), TypeError);
});
