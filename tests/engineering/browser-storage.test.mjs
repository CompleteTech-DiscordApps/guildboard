import assert from "node:assert/strict";
import test from "node:test";
import { createBrowserStorage } from "../support/browser-storage.mjs";

function expectNamedError(action, name) {
  assert.throws(action, (error) => error instanceof Error && error.name === name);
}

test("implements synchronous Storage operations with string values and stable key order", () => {
  const storage = createBrowserStorage();
  assert.equal(storage.length, 0);
  assert.equal(storage.key(0), null);
  assert.equal(storage.getItem("missing"), null);

  storage.setItem("", "雪🙂");
  storage.setItem("second", "two");
  assert.equal(storage.length, 2);
  assert.equal(storage.key(0), "");
  assert.equal(storage.key(1), "second");
  assert.equal(storage.getItem(""), "雪🙂");
  assert.equal(storage.getItem("second"), "two");

  storage.setItem("", 42);
  storage.setItem("second", "again");
  assert.equal(storage.getItem(""), "42");
  assert.equal(storage.getItem("second"), "again");
  assert.equal(storage.key(0), "");
  assert.equal(storage.key(1), "second");

  storage.removeItem("");
  assert.equal(storage.length, 1);
  assert.equal(storage.key(0), "second");
  storage.clear();
  assert.equal(storage.length, 0);
  assert.equal(storage.key(0), null);
});

test("uses injected backing stores for shared and isolated partitions", () => {
  const sharedBacking = new Map();
  const firstShared = createBrowserStorage({ backingStore: sharedBacking });
  const secondShared = createBrowserStorage({ backingStore: sharedBacking });
  const firstTab = createBrowserStorage({ backingStore: new Map() });
  const secondTab = createBrowserStorage({ backingStore: new Map() });

  firstShared.setItem("theme", "light");
  assert.equal(secondShared.getItem("theme"), "light");
  firstTab.setItem("draft", "one");
  secondTab.setItem("draft", "two");
  assert.equal(firstTab.getItem("draft"), "one");
  assert.equal(secondTab.getItem("draft"), "two");

  firstShared.clear();
  firstTab.clear();
  secondTab.clear();
  assert.equal(secondShared.length, 0);
});

test("enforces a quota in UTF-16 code units atomically and permits recovery", () => {
  const storage = createBrowserStorage({ quotaUnits: 7 });
  storage.setItem("a", "1234");
  storage.setItem("b", "x");
  assert.deepEqual([storage.key(0), storage.key(1)], ["a", "b"]);

  assert.throws(
    () => storage.setItem("a", "12345"),
    (error) =>
      error instanceof Error &&
      error.name === "QuotaExceededError" &&
      !error.message.includes("1234") &&
      !error.message.includes("12345"),
  );
  assert.equal(storage.getItem("a"), "1234");
  assert.deepEqual([storage.key(0), storage.key(1)], ["a", "b"]);

  storage.removeItem("b");
  storage.setItem("a", "12345");
  assert.equal(storage.getItem("a"), "12345");
  assert.equal(storage.key(0), "a");
});

test("counts non-ASCII key and value units deterministically", () => {
  const storage = createBrowserStorage({ quotaUnits: 4 });
  storage.setItem("界", "🙂");
  assert.equal(storage.length, 1);
  assert.equal(storage.getItem("界"), "🙂");
  assert.throws(() => storage.setItem("界", "🙂🙂"), { name: "QuotaExceededError" });
  assert.equal(storage.getItem("界"), "🙂");
});

test("denied access rejects every Storage operation without exposing stored values", () => {
  const backingStore = new Map([["secret-key", "secret-value"]]);
  const storage = createBrowserStorage({ backingStore, accessAllowed: false });
  const operations = [
    () => storage.length,
    () => storage.key(0),
    () => storage.getItem("secret-key"),
    () => storage.setItem("secret-key", "replacement"),
    () => storage.removeItem("secret-key"),
    () => storage.clear(),
  ];

  for (const operation of operations) {
    assert.throws(operation, (error) => {
      assert.equal(error.name, "SecurityError");
      assert.equal(error.message.includes("secret-key"), false);
      assert.equal(error.message.includes("secret-value"), false);
      return true;
    });
  }
  assert.deepEqual([...backingStore], [["secret-key", "secret-value"]]);
});

test("validates options and backing-store entries without mutating them", () => {
  const backingStore = new Map([["safe", "value"]]);
  assert.throws(() => createBrowserStorage({ quotaUnits: -1 }), RangeError);
  assert.throws(() => createBrowserStorage({ accessAllowed: "yes" }), TypeError);
  assert.throws(() => createBrowserStorage({ backingStore: new Map([["bad", 1]]) }), TypeError);
  assert.throws(() => createBrowserStorage({ unexpected: true }), TypeError);
  assert.deepEqual([...backingStore], [["safe", "value"]]);
});

test("clearing an injected store tears down values shared by its wrappers", () => {
  const backingStore = new Map();
  const first = createBrowserStorage({ backingStore });
  const second = createBrowserStorage({ backingStore });
  first.setItem("temporary", "value");
  second.clear();
  assert.equal(first.length, 0);
  assert.equal(first.getItem("temporary"), null);
});
