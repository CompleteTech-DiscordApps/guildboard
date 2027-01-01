import assert from "node:assert/strict";
import test from "node:test";
import { isDeepStrictEqual } from "node:util";
import { sequence } from "../../packages/collaboration/src/sequencer.ts";

const initialElements = () =>
  new Map([
    ["update-target", { revision: 4n, deleted: false, value: "before update" }],
    ["delete-target", { revision: 9n, deleted: false, value: "before delete" }],
    ["untouched", { revision: 2n, deleted: false, value: "keep" }],
  ]);

class Store {
  constructor({ elements = initialElements(), orderSensitive = false } = {}) {
    this.state = {
      lineage: "lineage",
      revision: 20n,
      elements,
      receipts: new Map(),
    };
    this.orderSensitive = orderSensitive;
    this.commits = [];
  }

  async transact(run) {
    return run({
      authorizeRead: async () => true,
      authorizeWrite: async () => true,
      receipt: async (key) => this.state.receipts.get(key),
      head: async () => ({ revision: this.state.revision, lineage: this.state.lineage }),
      element: async (id) => this.state.elements.get(id),
      validateCandidate: async () => true,
      commit: async (key, digest, revision, changes) => {
        const committed = changes.map((change, index) => ({
          ...change,
          value: this.orderSensitive ? `${change.value}:${index}` : change.value,
        }));
        this.commits.push({ key, digest, revision, changes: structuredClone(committed) });
        this.state.revision = revision;
        this.state.receipts.set(key, { digest, revision });
        for (const { id, ...record } of committed) this.state.elements.set(id, record);
      },
    });
  }

  async releaseResult(result) {
    return result;
  }
}

const originalChanges = [
  { id: "create-target", op: "create", expected: 0n, value: "created" },
  { id: "update-target", op: "update", expected: 4n, value: "updated" },
  { id: "delete-target", op: "delete", expected: 9n, value: "discarded" },
];

function permutations(items) {
  if (items.length <= 1) return [items];
  return items.flatMap((item, index) =>
    permutations(items.filter((_, otherIndex) => otherIndex !== index)).map((tail) => [item, ...tail]),
  );
}

function command(changes) {
  return {
    scope: "guild/board/actor",
    lineage: "lineage",
    operation: "compound-operation",
    // This opaque digest belongs to originalChanges order. Digest generation is out of scope.
    digest: "digest-for-original-create-update-delete-order",
    base: 20n,
    changes,
  };
}

function normalized(store) {
  return {
    revision: store.state.revision,
    elements: [...store.state.elements]
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([id, record]) => [id, record]),
    tombstones: [...store.state.elements]
      .filter(([, record]) => record.deleted)
      .map(([id, record]) => [id, record.revision])
      .sort(([left], [right]) => left.localeCompare(right)),
  };
}

test("distinct create, update, and delete changes commit the same compound for every order", async () => {
  let expected;
  for (const changes of permutations(originalChanges)) {
    const store = new Store();
    assert.deepEqual(await sequence(store, command(changes)), { status: "accepted", revision: 21n });
    assert.equal(store.commits.length, 1);
    assert.equal(store.commits[0].digest, "digest-for-original-create-update-delete-order");
    const actual = normalized(store);
    expected ??= actual;
    assert.deepEqual(actual, expected);
  }

  assert.deepEqual(expected, {
    revision: 21n,
    elements: [
      ["create-target", { revision: 1n, deleted: false, value: "created" }],
      ["delete-target", { revision: 10n, deleted: true, value: "" }],
      ["untouched", { revision: 2n, deleted: false, value: "keep" }],
      ["update-target", { revision: 5n, deleted: false, value: "updated" }],
    ],
    tombstones: [["delete-target", 10n]],
  });
});

test("stale, missing, and previously deleted targets reject atomically at every position", async () => {
  const invalidAt = (position, kind) => {
    const valid = originalChanges[position];
    const elements = initialElements();
    if (kind === "stale") {
      elements.set(`stale-${position}`, { revision: 4n, deleted: false, value: "stale base" });
      return {
        change: { ...valid, id: `stale-${position}`, op: "update", expected: 3n },
        elements,
      };
    } else if (kind === "missing") {
      return {
        change: { ...valid, id: `missing-${position}`, op: "update", expected: 1n },
        elements,
      };
    }
    elements.set(`deleted-${position}`, { revision: 6n, deleted: true, value: "" });
    return {
      change: { ...valid, id: `deleted-${position}`, op: "update", expected: 6n },
      elements,
    };
  };

  for (const changesOrder of permutations(originalChanges)) {
    for (const kind of ["stale", "missing", "deleted"]) {
      for (let position = 0; position < changesOrder.length; position++) {
        const { change, elements } = invalidAt(position, kind);
        const permuted = structuredClone(changesOrder);
        permuted[position] = change;
        const store = new Store({ elements });
        const before = normalized(store);
        assert.deepEqual(await sequence(store, command(permuted)), { status: "conflict" });
        assert.deepEqual(normalized(store), before);
        assert.equal(store.commits.length, 0);
        assert.equal(store.state.receipts.size, 0);
      }
    }
  }
});

test("the normalized comparison detects an order-sensitive store double", async () => {
  const outcomes = [];
  for (const changes of permutations(originalChanges)) {
    const store = new Store({ orderSensitive: true });
    assert.deepEqual(await sequence(store, command(changes)), { status: "accepted", revision: 21n });
    outcomes.push(normalized(store));
  }
  assert.ok(outcomes.slice(1).some((outcome) => !isDeepStrictEqual(outcome, outcomes[0])));
});
