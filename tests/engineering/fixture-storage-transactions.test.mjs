import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import test from "node:test";

import { createFixtureStorageTransactions } from "../support/fixture-storage-transactions.mjs";

const bytes = (...values) => Uint8Array.from(values);
const read = (snapshot, key) => snapshot.get(key);

test("publishes related draft and preview writes as one reader-visible snapshot", () => {
  const store = createFixtureStorageTransactions({ capacityBytes: 6 });
  const before = store.snapshot();
  const tx = store.begin();
  tx.set("draft", bytes(1, 2));
  tx.set("preview", bytes(3, 4, 5, 6));

  let concurrentRead;
  assert.equal(before.has("draft"), false);
  assert.equal(before.has("preview"), false);
  assert.equal(
    tx.commit({
      beforePublish: () => {
        concurrentRead = store.snapshot();
      },
    }),
    true,
  );

  assert.equal(concurrentRead.has("draft"), false);
  assert.equal(concurrentRead.has("preview"), false);
  const published = store.snapshot();
  assert.deepEqual(read(published, "draft"), bytes(1, 2));
  assert.deepEqual(read(published, "preview"), bytes(3, 4, 5, 6));
  assert.equal(published.totalBytes, 6);
});

test("stages removals and replacement against the detached starting snapshot", () => {
  const store = createFixtureStorageTransactions({
    capacityBytes: 7,
    initialEntries: new Map([
      ["draft", bytes(1, 2, 3, 4)],
      ["preview", bytes(5, 6, 7)],
    ]),
  });
  const tx = store.begin();
  tx.delete("preview");
  tx.set("draft", bytes(8, 9, 10, 11, 12, 13, 14));
  assert.deepEqual(store.snapshot().get("draft"), bytes(1, 2, 3, 4));
  assert.deepEqual(store.snapshot().get("preview"), bytes(5, 6, 7));
  assert.equal(tx.commit(), true);
  assert.deepEqual(store.snapshot().get("draft"), bytes(8, 9, 10, 11, 12, 13, 14));
  assert.equal(store.snapshot().has("preview"), false);
  assert.equal(store.snapshot().totalBytes, 7);
});

test("refuses a final state over capacity without publishing any staged change", () => {
  const store = createFixtureStorageTransactions({
    capacityBytes: 5,
    initialEntries: new Map([["draft", bytes(1, 2, 3)]]),
  });
  const tx = store.begin();
  tx.set("draft", bytes(4, 5, 6, 7));
  tx.set("preview", bytes(8, 9));
  assert.equal(tx.commit(), false);
  assert.deepEqual(store.snapshot().get("draft"), bytes(1, 2, 3));
  assert.equal(store.snapshot().has("preview"), false);
});

test("replacement at capacity counts the final state rather than old plus new bytes", () => {
  const store = createFixtureStorageTransactions({
    capacityBytes: 5,
    initialEntries: new Map([["draft", bytes(1, 2, 3, 4, 5)]]),
  });
  const tx = store.begin();
  tx.set("draft", bytes(6, 7, 8, 9, 10));
  assert.equal(tx.commit(), true);
  assert.deepEqual(store.snapshot().get("draft"), bytes(6, 7, 8, 9, 10));
  assert.equal(store.snapshot().totalBytes, 5);
});

test("rejects a stale commit after another transaction publishes", () => {
  const store = createFixtureStorageTransactions({ capacityBytes: 8 });
  const stale = store.begin();
  const winner = store.begin();
  stale.set("draft", bytes(1));
  winner.set("preview", bytes(2));
  assert.equal(winner.commit(), true);
  assert.equal(stale.commit(), false);
  assert.equal(store.snapshot().has("draft"), false);
  assert.deepEqual(store.snapshot().get("preview"), bytes(2));
});

test("abort cancels staged writes and removals", () => {
  const store = createFixtureStorageTransactions({
    capacityBytes: 4,
    initialEntries: new Map([["draft", bytes(1, 2)]]),
  });
  const tx = store.begin();
  tx.delete("draft");
  tx.set("preview", bytes(3, 4));
  assert.equal(tx.abort(), true);
  assert.equal(tx.commit(), false);
  assert.deepEqual(store.snapshot().get("draft"), bytes(1, 2));
  assert.equal(store.snapshot().has("preview"), false);
});

test("abort in beforePublish cancels publication and finalizes the transaction", () => {
  const store = createFixtureStorageTransactions({
    capacityBytes: 4,
    initialEntries: [["draft", bytes(1, 2)]],
  });
  const tx = store.begin();
  tx.delete("draft");
  tx.set("preview", bytes(3));

  const committed = tx.commit({
    beforePublish() {
      assert.equal(tx.abort(), true);
    },
  });

  assert.equal(committed, false);
  const after = store.snapshot();
  assert.equal(after.version, 0);
  assert.equal(store.totalBytes, 2);
  assert.deepEqual(after.entries(), [["draft", bytes(1, 2)]]);
  assert.equal(tx.commit(), false);
  assert.equal(tx.abort(), false);
});

test("beforePublish rejects further edits and nested commits on the same transaction", () => {
  const store = createFixtureStorageTransactions({ capacityBytes: 2 });
  const tx = store.begin();
  tx.set("draft", bytes(1));

  const committed = tx.commit({
    beforePublish() {
      assert.throws(() => tx.set("preview", bytes(2)), /commit in progress/);
      assert.throws(() => tx.delete("draft"), /commit in progress/);
      assert.equal(tx.commit(), false);
    },
  });

  assert.equal(committed, true);
  assert.equal(store.snapshot().version, 1);
  assert.deepEqual(store.snapshot().entries(), [["draft", bytes(1)]]);
});

test("failure immediately before publication leaves the snapshot unchanged", () => {
  const store = createFixtureStorageTransactions({ capacityBytes: 4 });
  const tx = store.begin();
  tx.set("draft", bytes(1, 2));
  tx.set("preview", bytes(3, 4));
  assert.throws(
    () =>
      tx.commit({
        beforePublish() {
          throw new Error("injected");
        },
      }),
    /injected/,
  );
  assert.equal(store.snapshot().totalBytes, 0);
  assert.equal(store.snapshot().has("draft"), false);
  assert.equal(store.snapshot().has("preview"), false);
  assert.equal(tx.commit(), true);
});

test("finalization is single-use for both commit and abort", () => {
  const committedStore = createFixtureStorageTransactions({ capacityBytes: 1 });
  const committed = committedStore.begin();
  committed.set("draft", bytes(1));
  assert.equal(committed.commit(), true);
  assert.equal(committed.commit(), false);
  assert.equal(committed.abort(), false);

  const aborted = committedStore.begin();
  assert.equal(aborted.abort(), true);
  assert.equal(aborted.abort(), false);
  assert.equal(aborted.commit(), false);
});

test("copies input and returned buffers so callers cannot mutate stored data", () => {
  const store = createFixtureStorageTransactions({ capacityBytes: 4 });
  const input = bytes(1, 2);
  const tx = store.begin();
  tx.set("draft", input);
  input[0] = 9;
  assert.equal(tx.commit(), true);

  const firstRead = store.snapshot().get("draft");
  firstRead[1] = 8;
  assert.deepEqual(store.snapshot().get("draft"), bytes(1, 2));
});

test("detaches initial Buffer views from their backing bytes", () => {
  const input = Buffer.from([0, 1, 2, 3]);
  const store = createFixtureStorageTransactions({
    capacityBytes: 2,
    initialEntries: [["draft", input.subarray(1, 3)]],
  });
  const before = store.snapshot();
  const tx = store.begin();
  input.fill(9);

  assert.deepEqual([...before.get("draft")], [1, 2]);
  assert.deepEqual(store.snapshot().get("draft"), bytes(1, 2));
  assert.equal(tx.commit(), true);
  assert.deepEqual(store.snapshot().get("draft"), bytes(1, 2));
});

test("copies a Buffer at set time so later mutations cannot change the draft", () => {
  const store = createFixtureStorageTransactions({ capacityBytes: 2 });
  const input = Buffer.from([1, 2]);
  const tx = store.begin();
  tx.set("draft", input);
  input[0] = 9;
  assert.equal(tx.commit(), true);
  input[1] = 8;
  assert.deepEqual([...store.snapshot().get("draft")], [1, 2]);
});

test("get and entries return independent copies of stored Buffer bytes", () => {
  const store = createFixtureStorageTransactions({ capacityBytes: 2 });
  const tx = store.begin();
  tx.set("draft", Buffer.from([1, 2]));
  assert.equal(tx.commit(), true);
  const snapshot = store.snapshot();
  snapshot.get("draft")[0] = 7;
  const [[, entryBytes]] = snapshot.entries();
  entryBytes[1] = 6;

  assert.deepEqual([...snapshot.get("draft")], [1, 2]);
  assert.deepEqual(store.snapshot().entries(), [["draft", bytes(1, 2)]]);
  assert.equal(snapshot.get("missing"), undefined);
});

test("rechecks freshness after a prepublication callback causes a competing commit", () => {
  const store = createFixtureStorageTransactions({ capacityBytes: 4 });
  const tx = store.begin();
  tx.set("draft", bytes(1));
  const competitor = store.begin();
  competitor.set("preview", bytes(2));

  assert.equal(tx.commit({ beforePublish: () => competitor.commit() }), false);
  assert.equal(store.snapshot().has("draft"), false);
  assert.deepEqual(store.snapshot().get("preview"), bytes(2));
});

test("validates capacity, keys and byte buffers", () => {
  assert.throws(() => createFixtureStorageTransactions({ capacityBytes: -1 }), RangeError);
  const store = createFixtureStorageTransactions({ capacityBytes: 2 });
  const tx = store.begin();
  assert.throws(() => tx.set(1, bytes(1)), TypeError);
  assert.throws(() => tx.set("draft", [1]), TypeError);
  assert.throws(() => tx.delete(1), TypeError);
});
