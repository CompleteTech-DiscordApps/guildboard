import assert from "node:assert/strict";
import { test } from "node:test";
import { createFixtureStorage } from "../support/fixture-storage-faults.mjs";

const bytes = (...values) => Uint8Array.from(values);
const entries = (storage, namespace) => storage.stableInventory(namespace).entries;
const stableFileBytes = (storage, namespace, path) => {
  const inventory = storage.stableInventory(namespace);
  const entry = inventory.entries.find((candidate) => candidate.path === path);
  return entry && inventory.contents.find((candidate) => candidate.fileId === entry.fileId)?.bytes;
};

test("publishes synced content by rename and records content-free deterministic history", () => {
  const storage = createFixtureStorage();
  const source = bytes(1, 2, 3);
  assert.deepEqual(storage.write("one", "draft", source), { ok: true, bytesWritten: 3 });
  source[0] = 99;
  assert.deepEqual(storage.syncFile("one", "draft"), { ok: true });
  assert.deepEqual(storage.rename("one", "draft", "board"), { ok: true });
  assert.deepEqual(entries(storage, "one"), []);
  assert.deepEqual(storage.syncDirectory("one"), { ok: true });

  const inventory = storage.stableInventory("one");
  assert.deepEqual(inventory.entries.map(({ path }) => path), ["board"]);
  assert.deepEqual(stableFileBytes(storage, "one", "board"), bytes(1, 2, 3));
  assert.deepEqual(storage.read("one", "board"), bytes(1, 2, 3));
  assert.deepEqual(storage.history().map(({ operation, outcome }) => [operation, outcome]), [
    ["write", "complete"],
    ["syncFile", "synced"],
    ["rename", "renamed"],
    ["syncDirectory", "synced"],
  ]);
  assert.equal(JSON.stringify(storage.history()).includes("1,2,3"), false);
});

test("short write leaves partial volatile progress and retry can complete publication", () => {
  const storage = createFixtureStorage({
    faults: [{ operation: "write", call: 1, kind: "short-write", bytesWritten: 2 }],
  });
  const input = bytes(4, 5, 6, 7);
  assert.deepEqual(storage.write("retry", "pending", input), { ok: false, code: "SHORT_WRITE" });
  input.fill(0);
  assert.deepEqual(storage.read("retry", "pending"), bytes(4, 5));
  assert.deepEqual(storage.write("retry", "pending", bytes(4, 5, 6, 7)), {
    ok: true,
    bytesWritten: 4,
  });
  assert.deepEqual(storage.syncFile("retry", "pending"), { ok: true });
  assert.deepEqual(storage.rename("retry", "pending", "final"), { ok: true });
  assert.deepEqual(storage.syncDirectory("retry"), { ok: true });
  storage.restart("retry");
  assert.deepEqual(storage.read("retry", "final"), bytes(4, 5, 6, 7));
});

test("restart loses volatile bytes before file sync and retains them after file sync", () => {
  const before = createFixtureStorage();
  before.write("n", "f", bytes(8, 9));
  before.restart("n");
  assert.equal(before.read("n", "f"), undefined);
  assert.deepEqual(before.stableInventory("n"), { entries: [], contents: [] });

  const after = createFixtureStorage();
  after.write("n", "f", bytes(8, 9));
  after.syncFile("n", "f");
  after.restart("n");
  assert.equal(after.read("n", "f"), undefined);
  assert.deepEqual(entries(after, "n"), []);
  assert.deepEqual(
    after.stableInventory("n").contents.map(({ bytes: value }) => value),
    [bytes(8, 9)],
  );
});

test("restart distinguishes directory entry loss before sync from survival after sync", () => {
  const before = createFixtureStorage();
  before.write("n", "f", bytes(10));
  before.syncFile("n", "f");
  before.restart("n");
  assert.equal(before.read("n", "f"), undefined);

  const after = createFixtureStorage();
  after.write("n", "f", bytes(10));
  after.syncFile("n", "f");
  after.syncDirectory("n");
  after.restart("n");
  assert.deepEqual(after.read("n", "f"), bytes(10));
});

test("failed sync and rename are injected on named calls without publication", () => {
  const storage = createFixtureStorage({
    faults: [
      { operation: "syncFile", call: 1, kind: "fail" },
      { operation: "rename", call: 1, kind: "fail" },
    ],
  });
  storage.write("faults", "temp", bytes(11, 12));
  assert.deepEqual(storage.syncFile("faults", "temp"), { ok: false, code: "SYNC_FAILED" });
  assert.deepEqual(storage.syncFile("faults", "temp"), { ok: true });
  assert.deepEqual(storage.rename("faults", "temp", "final"), { ok: false, code: "RENAME_FAILED" });
  assert.deepEqual(storage.rename("faults", "temp", "final"), { ok: true });
  storage.syncDirectory("faults");
  storage.restart("faults");
  assert.deepEqual(storage.read("faults", "final"), bytes(11, 12));
});

test("replacing an existing object recovers its old or new value at sync boundaries", () => {
  const storage = createFixtureStorage();
  storage.write("replace", "object", bytes(1));
  storage.syncFile("replace", "object");
  storage.syncDirectory("replace");

  storage.write("replace", "temp", bytes(2));
  storage.syncFile("replace", "temp");
  storage.rename("replace", "temp", "object");
  storage.restart("replace");
  assert.deepEqual(storage.read("replace", "object"), bytes(1));

  storage.write("replace", "temp", bytes(3));
  storage.syncFile("replace", "temp");
  storage.rename("replace", "temp", "object");
  storage.syncDirectory("replace");
  storage.restart("replace");
  assert.deepEqual(storage.read("replace", "object"), bytes(3));
});

test("namespaces stay independent and returned byte snapshots are caller-owned", () => {
  const storage = createFixtureStorage();
  const first = bytes(20, 21);
  storage.write("a", "same", first);
  first[0] = 0;
  storage.syncFile("a", "same");
  storage.syncDirectory("a");
  storage.write("b", "same", bytes(30));
  storage.syncFile("b", "same");
  storage.syncDirectory("b");

  const inspect = storage.stableInventory("a");
  inspect.contents[0].bytes[0] = 99;
  assert.deepEqual(stableFileBytes(storage, "a", "same"), bytes(20, 21));
  storage.restart("a");
  assert.deepEqual(storage.read("a", "same"), bytes(20, 21));
  assert.deepEqual(storage.read("b", "same"), bytes(30));
  assert.deepEqual(entries(storage, "b").map(({ path }) => path), ["same"]);
});

test("rejects malformed faults without constructing an ambiguous schedule", () => {
  assert.throws(
    () => createFixtureStorage({ faults: [{ operation: "rename", call: 0, kind: "fail" }] }),
    /Invalid fixture fault/u,
  );
  assert.throws(
    () =>
      createFixtureStorage({
        faults: [{ operation: "syncFile", call: 1, kind: "short-write", bytesWritten: 1 }],
      }),
    /Short writes/u,
  );
});
