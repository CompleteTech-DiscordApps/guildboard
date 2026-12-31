import assert from "node:assert/strict";
import test from "node:test";

import { createFixtureStorageQuota } from "../support/fixture-storage-quota.mjs";

test("reserves and commits an object at exact capacity", () => {
  const quota = createFixtureStorageQuota(8);

  const reservation = quota.reserve("draft", 8);
  assert.ok(reservation);
  assert.deepEqual(quota.snapshot(), {
    capacityBytes: 8,
    committedBytes: 0,
    pendingBytes: 8,
    availableBytes: 0,
  });
  assert.equal(reservation.commit(), true);
  assert.equal(quota.get("draft"), 8);
  assert.deepEqual(quota.snapshot(), {
    capacityBytes: 8,
    committedBytes: 8,
    pendingBytes: 0,
    availableBytes: 0,
  });
});

test("counts only replacement growth while retaining the committed object", () => {
  const quota = createFixtureStorageQuota(10);
  quota.reserve("draft", 6).commit();

  const replacement = quota.reserve("draft", 10);
  assert.ok(replacement);
  assert.equal(quota.get("draft"), 6);
  assert.deepEqual(quota.snapshot(), {
    capacityBytes: 10,
    committedBytes: 6,
    pendingBytes: 4,
    availableBytes: 0,
  });
  assert.equal(replacement.commit(), true);
  assert.equal(quota.get("draft"), 10);
});

test("refuses growth without changing the object or an earlier pending reservation", () => {
  const quota = createFixtureStorageQuota(10);
  quota.reserve("draft", 6).commit();
  const accepted = quota.reserve("draft", 9);

  assert.ok(accepted);
  assert.equal(quota.reserve("other", 2), null);
  assert.equal(quota.reserve("draft", 11), null);
  assert.equal(quota.get("draft"), 6);
  assert.deepEqual(quota.snapshot(), {
    capacityBytes: 10,
    committedBytes: 6,
    pendingBytes: 3,
    availableBytes: 1,
  });
  assert.equal(accepted.commit(), true);
  assert.equal(quota.get("draft"), 9);
});

test("shrinks a committed object and deletes it without disturbing other keys", () => {
  const quota = createFixtureStorageQuota(10);
  quota.reserve("a", 7).commit();
  quota.reserve("b", 3).commit();

  const shrink = quota.reserve("a", 2);
  assert.ok(shrink);
  assert.equal(quota.snapshot().pendingBytes, 0);
  assert.equal(shrink.commit(), true);
  assert.equal(quota.snapshot().committedBytes, 5);
  assert.equal(quota.delete("b"), true);
  assert.equal(quota.get("b"), undefined);
  assert.equal(quota.snapshot().committedBytes, 2);
  assert.equal(quota.delete("b"), false);
});

test("keeps zero-byte entries distinct from absent keys", () => {
  const quota = createFixtureStorageQuota(0);
  const zero = quota.reserve("empty", 0);
  assert.ok(zero);
  assert.equal(zero.commit(), true);
  assert.equal(quota.has("empty"), true);
  assert.equal(quota.get("empty"), 0);
  assert.equal(quota.delete("empty"), true);
  assert.equal(quota.has("empty"), false);
});

test("makes an older same-key handle stale when a newer reservation succeeds", () => {
  const quota = createFixtureStorageQuota(10);
  const first = quota.reserve("draft", 4);
  const successor = quota.reserve("draft", 7);

  assert.ok(first);
  assert.ok(successor);
  assert.equal(quota.snapshot().pendingBytes, 7);
  assert.equal(first.abandon(), false);
  assert.equal(first.commit(), false);
  assert.equal(quota.snapshot().pendingBytes, 7);
  assert.equal(successor.commit(), true);
  assert.equal(quota.get("draft"), 7);
});

test("abandoning a reservation releases only its own pending bytes", () => {
  const quota = createFixtureStorageQuota(10);
  const first = quota.reserve("draft", 4);
  const successor = quota.reserve("draft", 7);

  assert.ok(first);
  assert.ok(successor);
  assert.equal(first.abandon(), false);
  assert.equal(successor.abandon(), true);
  assert.equal(successor.abandon(), false);
  assert.equal(quota.snapshot().pendingBytes, 0);
  assert.equal(quota.snapshot().committedBytes, 0);
});

test("a failed successor attempt does not stale the active reservation", () => {
  const quota = createFixtureStorageQuota(8);
  const active = quota.reserve("draft", 6);

  assert.ok(active);
  assert.equal(quota.reserve("other", 3), null);
  assert.equal(quota.reserve("draft", 9), null);
  assert.equal(active.commit(), true);
  assert.equal(quota.get("draft"), 6);
});

test("deletion invalidates pending handles and releases committed bytes", () => {
  const quota = createFixtureStorageQuota(10);
  quota.reserve("draft", 5).commit();
  const pending = quota.reserve("draft", 8);

  assert.ok(pending);
  assert.equal(quota.delete("draft"), true);
  assert.equal(pending.commit(), false);
  assert.equal(pending.abandon(), false);
  assert.deepEqual(quota.snapshot(), {
    capacityBytes: 10,
    committedBytes: 0,
    pendingBytes: 0,
    availableBytes: 10,
  });
});

test("isolates accounting across stores", () => {
  const first = createFixtureStorageQuota(5);
  const second = createFixtureStorageQuota(5);
  first.reserve("draft", 5).commit();

  assert.equal(first.reserve("other", 1), null);
  assert.ok(second.reserve("other", 5));
  assert.equal(second.snapshot().committedBytes, 0);
  assert.equal(first.get("draft"), 5);
});

test("rejects capacities and sizes outside the safe nonnegative integer range", () => {
  assert.throws(() => createFixtureStorageQuota(-1), RangeError);
  assert.throws(() => createFixtureStorageQuota(Number.MAX_SAFE_INTEGER + 1), RangeError);

  const quota = createFixtureStorageQuota(Number.MAX_SAFE_INTEGER);
  assert.throws(() => quota.reserve("draft", -1), RangeError);
  assert.throws(() => quota.reserve("draft", 1.5), RangeError);
  assert.throws(() => quota.reserve("draft", Number.MAX_SAFE_INTEGER + 1), RangeError);
  assert.equal(quota.snapshot().pendingBytes, 0);
});

test("does not mutate the committed entry when replacement cannot fit", () => {
  const quota = createFixtureStorageQuota(Number.MAX_SAFE_INTEGER);
  const original = quota.reserve("draft", Number.MAX_SAFE_INTEGER);
  assert.ok(original);
  original.commit();

  assert.equal(quota.reserve("other", 1), null);
  assert.equal(quota.get("draft"), Number.MAX_SAFE_INTEGER);
  assert.equal(quota.snapshot().committedBytes, Number.MAX_SAFE_INTEGER);
});
