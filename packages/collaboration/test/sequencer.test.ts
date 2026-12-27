import assert from "node:assert/strict";
import test from "node:test";
import { sequence } from "../src/sequencer.js";
import type { Change, Command, Store, Transaction, Result } from "../src/sequencer.js";

type State = {
  revision: bigint;
  lineage: string;
  elements: Map<string, { revision: bigint; deleted: boolean; value: string }>;
  receipts: Map<string, { digest: string; revision: bigint }>;
};
class Fake implements Store {
  state: State = { revision: 0n, lineage: "l", elements: new Map(), receipts: new Map() };
  read = true;
  write = true;
  release = true;
  fail = false;
  candidateValid = true;
  queue: Promise<void> = Promise.resolve();
  async transact<T>(fn: (tx: Transaction) => Promise<T>): Promise<T> {
    const previous = this.queue;
    let unlock!: () => void;
    this.queue = new Promise<void>((resolve) => {
      unlock = resolve;
    });
    await previous;
    const draft = structuredClone(this.state);
    try {
      const result = await fn({
        authorizeRead: async () => this.read,
        authorizeWrite: async () => this.write,
        receipt: async (key) => draft.receipts.get(key),
        head: async () => ({ revision: draft.revision, lineage: draft.lineage }),
        element: async (id) => draft.elements.get(id),
        validateCandidate: async () => this.candidateValid,
        commit: async (key, digest, revision, changes) => {
          draft.revision = revision;
          for (const change of changes)
            draft.elements.set(change.id, {
              revision: change.revision,
              deleted: change.deleted,
              value: change.value,
            });
          draft.receipts.set(key, { digest, revision });
        },
      });
      if (this.fail) throw Error("commit failed");
      this.state = draft;
      return result;
    } finally {
      unlock();
    }
  }
  async releaseResult(result: Result): Promise<Result> {
    return this.release ? result : { status: "unavailable" };
  }
}
const create = (id: string, value = id): Change => ({ id, expected: 0n, op: "create", value });
const command = (operation: string, changes: Change[], extra: Partial<Command> = {}): Command => ({
  scope: "guild/board/actor",
  lineage: "l",
  operation,
  digest: operation,
  base: 0n,
  changes,
  ...extra,
});

test("accepted compounds have one revision and disjoint stale bases succeed", async () => {
  const db = new Fake();
  assert.deepEqual(await sequence(db, command("a", [create("a"), create("b")])), {
    status: "accepted",
    revision: 1n,
  });
  assert.deepEqual(await sequence(db, command("b", [create("c")])), {
    status: "accepted",
    revision: 2n,
  });
  assert.equal(db.state.elements.size, 3);
});
test("denial precedes receipt lookup, writes and release; retry only needs read", async () => {
  const db = new Fake();
  const c = command("a", [create("a")]);
  db.read = false;
  assert.equal((await sequence(db, c)).status, "denied");
  assert.equal(db.state.revision, 0n);
  db.read = true;
  db.write = false;
  assert.equal((await sequence(db, c)).status, "denied");
  assert.equal(db.state.revision, 0n);
  db.write = true;
  await sequence(db, c);
  db.write = false;
  assert.equal((await sequence(db, c)).status, "accepted");
  db.read = false;
  assert.equal((await sequence(db, c)).status, "denied");
  db.read = true;
  db.release = false;
  assert.equal((await sequence(db, c)).status, "unavailable");
  assert.equal(db.state.revision, 1n);
});
test("release failure conceals receipt misses and hits when writes are denied", async () => {
  const db = new Fake();
  const saved = command("saved", [create("a")]);
  await sequence(db, saved);
  db.write = false;
  db.release = false;
  const before = structuredClone(db.state);
  for (const c of [command("missing", [create("b")]), saved, { ...saved, digest: "other" }]) {
    assert.deepEqual(await sequence(db, c), { status: "unavailable" });
    assert.deepEqual(db.state, before);
  }
  db.read = false;
  assert.deepEqual(await sequence(db, saved), { status: "denied" });
  assert.deepEqual(db.state, before);
});
test("conflicts reject the entire compound including tombstone and future base", async () => {
  const db = new Fake();
  await sequence(db, command("a", [create("a"), create("b")]));
  const before = structuredClone(db.state);
  assert.equal(
    (
      await sequence(
        db,
        command("b", [
          { id: "a", op: "update", expected: 1n, value: "new" },
          { id: "b", op: "delete", expected: 2n, value: "" },
        ]),
      )
    ).status,
    "conflict",
  );
  assert.deepEqual(db.state, before);
  assert.equal(
    (await sequence(db, command("future", [create("c")], { base: 2n }))).status,
    "conflict",
  );
  await sequence(db, command("delete", [{ id: "a", op: "delete", expected: 1n, value: "" }]));
  assert.equal((await sequence(db, command("resurrect", [create("a")]))).status, "conflict");
});
test("concurrent duplicates commit once; digest mismatch, retired lineage and failures do not write", async () => {
  const db = new Fake();
  const c = command("a", [create("a")]);
  assert.deepEqual(await Promise.all([sequence(db, c), sequence(db, c)]), [
    { status: "accepted", revision: 1n },
    { status: "accepted", revision: 1n },
  ]);
  assert.equal((await sequence(db, { ...c, digest: "different" })).status, "idempotency_conflict");
  db.state.lineage = "next";
  assert.equal((await sequence(db, c)).status, "accepted");
  assert.equal((await sequence(db, command("old", [create("b")]))).status, "lineage_changed");
  db.fail = true;
  assert.equal(
    (await sequence(db, command("new", [create("b")], { lineage: "next" }))).status,
    "unavailable",
  );
  assert.equal(db.state.revision, 1n);
  assert.equal(db.state.elements.has("b"), false);
});
test("rejects empty or duplicate footprints with no writes", async () => {
  const db = new Fake();
  assert.equal((await sequence(db, command("empty", []))).status, "invalid");
  assert.equal(
    (await sequence(db, command("duplicate", [create("a"), create("a")]))).status,
    "invalid",
  );
  assert.equal(db.state.revision, 0n);
});

test("candidate validation rejects the compound without side effects", async () => {
  const db = new Fake();
  db.candidateValid = false;
  assert.equal(
    (await sequence(db, command("bad-scene", [create("a"), create("b")]))).status,
    "conflict",
  );
  assert.equal(db.state.revision, 0n);
  assert.equal(db.state.elements.size, 0);
  assert.equal(db.state.receipts.size, 0);
});
