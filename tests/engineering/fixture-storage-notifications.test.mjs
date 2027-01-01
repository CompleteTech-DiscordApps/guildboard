import assert from "node:assert/strict";
import test from "node:test";

import { createFixtureStorageNotifications } from "../support/fixture-storage-notifications.mjs";

function observe(partition, label, options) {
  const notices = [];
  const tab = partition.openTab(label, (notice) => notices.push(notice), options);
  return { ...tab, notices };
}

test("shares synchronous storage but delivers the original changes one at a time", () => {
  const backingStore = new Map([["size", "1"]]);
  const partition = createFixtureStorageNotifications({ backingStore });
  const writer = observe(partition, "writer");
  const reader = observe(partition, "reader");

  assert.equal(writer.storage.setItem("size", 2), undefined);
  assert.equal(reader.storage.getItem("size"), "2");
  writer.storage.setItem("size", "2");
  writer.storage.setItem("size", 3);
  assert.equal(backingStore.get("size"), "3");
  assert.equal(reader.storage.length, 1);
  assert.equal(reader.storage.key(0), "size");
  assert.equal(reader.storage.key(1), null);
  assert.deepEqual(reader.notices, []);
  assert.equal(partition.pendingCount, 2);

  assert.equal(partition.deliverOne(), true);
  assert.deepEqual(reader.notices, [{ key: "size", oldValue: "1", newValue: "2" }]);
  assert.equal(reader.storage.getItem("size"), "3");
  assert.equal(partition.deliverOne(), true);
  assert.deepEqual(reader.notices[1], { key: "size", oldValue: "2", newValue: "3" });
  assert.equal(partition.deliverOne(), false);
  assert.deepEqual(writer.notices, []);
});

test("distinguishes empty strings, missing keys and a single clear of multiple entries", () => {
  const partition = createFixtureStorageNotifications();
  const { storage } = observe(partition, "writer");
  storage.setItem("first", "a");
  storage.setItem("second", "b");
  const reader = observe(partition, "reader");

  storage.setItem("", "");
  storage.removeItem("");
  storage.removeItem("");
  storage.clear();
  storage.clear();
  assert.equal(reader.storage.length, 0);
  assert.equal(partition.pendingCount, 3);
  for (let i = 0; i < 3; i++) assert.equal(partition.deliverOne(), true);
  assert.deepEqual(reader.notices, [
    { key: "", oldValue: null, newValue: "" },
    { key: "", oldValue: "", newValue: null },
    { key: null, oldValue: null, newValue: null },
  ]);
  assert.equal(partition.deliverOne(), false);
});

test("captures values after input conversion and rejects a tab disposed during conversion", () => {
  const partition = createFixtureStorageNotifications();
  const writer = observe(partition, "writer");
  const reader = observe(partition, "reader");
  let conversions = 0;
  writer.storage.setItem(1, {
    toString() {
      conversions++;
      writer.storage.setItem("1", "inner");
      return "outer";
    },
  });
  assert.equal(conversions, 1);
  partition.deliverOne();
  partition.deliverOne();
  assert.deepEqual(reader.notices, [
    { key: "1", oldValue: null, newValue: "inner" },
    { key: "1", oldValue: "inner", newValue: "outer" },
  ]);

  for (const method of ["getItem", "removeItem"]) {
    const tab = observe(partition, "temporary");
    const key = {
      toString() {
        tab.dispose();
        return "1";
      },
    };
    assert.throws(() => tab.storage[method](key), /disposed/);
  }
  assert.equal(reader.storage.getItem("1"), "outer");
  assert.equal(partition.pendingCount, 0);
});

test("quota denial preserves the prior value, key order and accepted notices", () => {
  const backingStore = new Map([["b", "x"]]);
  const partition = createFixtureStorageNotifications({ backingStore, quotaUnits: 5 });
  const { storage } = observe(partition, "writer");
  const reader = observe(partition, "reader");
  storage.setItem("a", "🙂");
  assert.throws(() => storage.setItem("a", "🙂!"), { name: "QuotaExceededError" });
  assert.deepEqual(
    [...backingStore],
    [
      ["b", "x"],
      ["a", "🙂"],
    ],
  );
  assert.equal(partition.pendingCount, 1);
  partition.deliverOne();
  assert.deepEqual(reader.notices, [{ key: "a", oldValue: null, newValue: "🙂" }]);
  storage.setItem("a", "y");
  partition.deliverOne();
  assert.deepEqual(reader.notices[1], { key: "a", oldValue: "🙂", newValue: "y" });
});

test("denied tabs can neither access storage nor receive notices", () => {
  const backingStore = new Map();
  const partition = createFixtureStorageNotifications({ backingStore });
  const denied = observe(partition, "denied", { accessAllowed: false });
  const writer = observe(partition, "writer");
  const reader = observe(partition, "reader");
  writer.storage.setItem("k", "v");
  const key = { toString: () => assert.fail("denied operation converted its input") };
  const { storage } = denied;
  for (const attempt of [
    () => storage.length,
    () => storage.key(0),
    () => storage.getItem(key),
    () => storage.setItem(key, "other"),
    () => storage.removeItem(key),
    () => storage.clear(),
  ]) {
    assert.throws(attempt, { name: "SecurityError" });
  }
  assert.deepEqual([...backingStore], [["k", "v"]]);
  assert.equal(partition.pendingCount, 1);
  partition.deliverOne();
  assert.deepEqual(reader.notices, [{ key: "k", oldValue: null, newValue: "v" }]);
  assert.deepEqual(denied.notices, []);
  assert.deepEqual(writer.notices, []);
});

test("listener writes wait behind earlier deliveries and cannot recurse into delivery", () => {
  const partition = createFixtureStorageNotifications({ maxPending: 3 });
  const writer = observe(partition, "writer");
  const responder = partition.openTab("responder", (notice) => {
    assert.deepEqual(notice, { key: "k", oldValue: null, newValue: "first" });
    assert.throws(() => {
      notice.newValue = "changed";
    }, TypeError);
    responder.storage.setItem("k", "reply");
    assert.throws(() => partition.deliverOne(), /delivery/i);
  });
  const reader = observe(partition, "reader");

  writer.storage.setItem("k", "first");
  partition.deliverOne();
  assert.equal(reader.storage.getItem("k"), "reply");
  assert.equal(partition.pendingCount, 3);
  assert.deepEqual(reader.notices, []);
  assert.deepEqual(writer.notices, []);
  partition.deliverOne();
  assert.deepEqual(reader.notices, [{ key: "k", oldValue: null, newValue: "first" }]);
  partition.deliverOne();
  partition.deliverOne();
  const reply = { key: "k", oldValue: "first", newValue: "reply" };
  assert.deepEqual(writer.notices, [reply]);
  assert.deepEqual(reader.notices[1], reply);
  assert.equal(partition.deliverOne(), false);
});

test("a replacement never inherits queued work or control from a disposed tab", () => {
  const partition = createFixtureStorageNotifications({ maxPending: 2 });
  const writer = observe(partition, "writer");
  const previous = observe(partition, "peer");
  writer.storage.setItem("k", "before");
  previous.dispose();
  assert.equal(partition.pendingCount, 0);
  const replacement = observe(partition, "peer");
  previous.dispose();
  assert.throws(() => previous.storage.setItem("k", "stale"), /disposed/);
  assert.throws(() => previous.storage.getItem("k"), /disposed/);
  assert.equal(replacement.storage.getItem("k"), "before");
  writer.storage.setItem("k", "after");
  writer.dispose();
  assert.equal(partition.deliverOne(), true);
  assert.deepEqual(replacement.notices, [{ key: "k", oldValue: "before", newValue: "after" }]);
  assert.deepEqual(previous.notices, []);
  assert.equal(partition.deliverOne(), false);
});

test("colliding labels and keys in independent partitions share no data or delivery", () => {
  const left = createFixtureStorageNotifications({ backingStore: new Map() });
  const right = createFixtureStorageNotifications({ backingStore: new Map() });
  const leftWriter = observe(left, "writer");
  const rightWriter = observe(right, "writer");
  const leftReader = observe(left, "reader");
  const rightReader = observe(right, "reader");
  leftWriter.storage.setItem("k", "left");
  assert.equal(rightReader.storage.getItem("k"), null);
  assert.equal(right.pendingCount, 0);
  rightWriter.storage.setItem("k", "right");
  right.deliverOne();
  assert.deepEqual(rightReader.notices, [{ key: "k", oldValue: null, newValue: "right" }]);
  assert.deepEqual(leftReader.notices, []);
  assert.equal(leftReader.storage.getItem("k"), "left");
  left.deliverOne();
  assert.deepEqual(leftReader.notices, [{ key: "k", oldValue: null, newValue: "left" }]);
  assert.equal(right.deliverOne(), false);
});

test("insufficient capacity refuses the entire change and preserves earlier deliveries", () => {
  const backingStore = new Map();
  const partition = createFixtureStorageNotifications({ backingStore, maxPending: 2 });
  const { storage } = observe(partition, "writer");
  const first = observe(partition, "first");
  const second = observe(partition, "second");
  storage.setItem("k", 1);
  storage.setItem("k", "1");
  storage.removeItem("missing");
  assert.equal(partition.pendingCount, 2);
  partition.deliverOne();

  for (const change of [
    () => storage.setItem("k", 2),
    () => storage.setItem("other", 3),
    () => storage.removeItem("k"),
    () => storage.clear(),
  ]) {
    assert.throws(change, { name: "RangeError", message: /capacity/i });
    assert.deepEqual([...backingStore], [["k", "1"]]);
    assert.equal(partition.pendingCount, 1);
  }
  partition.deliverOne();
  const accepted = { key: "k", oldValue: null, newValue: "1" };
  assert.deepEqual(first.notices, [accepted]);
  assert.deepEqual(second.notices, [accepted]);
  storage.removeItem("k");
  assert.equal(backingStore.size, 0);
  partition.deliverOne();
  partition.deliverOne();
  const removal = { key: "k", oldValue: "1", newValue: null };
  assert.deepEqual(first.notices, [accepted, removal]);
  assert.deepEqual(second.notices, [accepted, removal]);
});

test("listener failure consumes only its own delivery and releases the delivery guard", () => {
  const partition = createFixtureStorageNotifications();
  const { storage } = observe(partition, "writer");
  partition.openTab("failing", () => {
    throw new Error("listener failed");
  });
  const reader = observe(partition, "reader");
  storage.setItem("k", "v");
  assert.throws(() => partition.deliverOne(), /listener failed/);
  assert.equal(partition.pendingCount, 1);
  assert.equal(partition.deliverOne(), true);
  assert.deepEqual(reader.notices, [{ key: "k", oldValue: null, newValue: "v" }]);
});

test("a listener cannot use a single freed slot to publish to two peers", () => {
  const partition = createFixtureStorageNotifications({ maxPending: 2 });
  const writer = observe(partition, "writer");
  const responder = partition.openTab("responder", () => {
    responder.storage.setItem("k", "reply");
  });
  const reader = observe(partition, "reader");
  writer.storage.setItem("k", "original");

  assert.throws(() => partition.deliverOne(), /capacity/i);
  assert.equal(writer.storage.getItem("k"), "original");
  assert.equal(partition.pendingCount, 1);
  assert.equal(partition.deliverOne(), true);
  assert.deepEqual(reader.notices, [{ key: "k", oldValue: null, newValue: "original" }]);
  assert.deepEqual(writer.notices, []);
  assert.equal(partition.deliverOne(), false);
});

test("invalid limits and registrations leave the partition usable", () => {
  for (const maxPending of [0, -1, 1.5, 4_097, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => createFixtureStorageNotifications({ maxPending }), RangeError);
  }
  const partition = createFixtureStorageNotifications();
  assert.throws(() => partition.openTab("reader", null), TypeError);
  assert.throws(() => observe(partition, ""), TypeError);
  assert.throws(() => observe(partition, "reader", { accessAllowed: "yes" }), TypeError);
  const reader = observe(partition, "reader");
  assert.throws(() => observe(partition, "reader"), TypeError);
  observe(partition, "writer").storage.setItem("k", "v");
  assert.equal(partition.pendingCount, 1);
  partition.dispose();
  partition.dispose();
  assert.equal(partition.pendingCount, 0);
  assert.equal(partition.deliverOne(), false);
  assert.deepEqual(reader.notices, []);
  assert.throws(() => reader.storage.clear(), /disposed/);
  assert.throws(() => observe(partition, "new"), /disposed/);
});
