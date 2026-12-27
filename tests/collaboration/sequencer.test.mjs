import assert from "node:assert/strict";
import test from "node:test";
import { sequence } from "@guildboard/collaboration";

function board() {
  // Keep board and element revisions distinct, and share receipts across lineages.
  const state = {
    lineage: "original",
    revision: 7n,
    elements: new Map(),
    receipts: new Map(),
    commits: 0,
  };
  return {
    state,
    releaseResult: async (result) => result,
    transact: async (run) =>
      run({
        authorizeRead: async () => true,
        authorizeWrite: async () => true,
        head: async () => ({ lineage: state.lineage, revision: state.revision }),
        receipt: async (key) => state.receipts.get(key),
        element: async (id) => state.elements.get(id),
        validateCandidate: async () => true,
        commit: async (key, digest, revision, changes) => {
          state.commits++;
          state.revision = revision;
          state.receipts.set(key, { digest, revision });
          for (const { id, ...record } of changes) state.elements.set(id, record);
        },
      }),
  };
}

function command(operation, id, op, expected, value) {
  return {
    scope: "guild/board/alice",
    lineage: "original",
    operation,
    digest: `digest-${operation}-${id}`,
    base: 7n,
    changes: [{ id, op, expected, value }],
  };
}

async function expectAccepted(store, intent, revision) {
  assert.deepEqual(await sequence(store, intent), { status: "accepted", revision });
}

for (const [dimension, override] of [
  ["actor scope", { scope: "guild/board/bob" }],
  ["active lineage", { lineage: "restored" }],
]) {
  test(`the same operation ID commits and retries independently by ${dimension}`, async () => {
    const store = board();
    const first = command("shared", "a", "create", 0n, "one");
    const second = { ...command("shared", "b", "create", 0n, "two"), ...override };
    await expectAccepted(store, first, 8n);
    store.state.lineage = second.lineage;
    await expectAccepted(store, second, 9n);
    assert.equal(store.state.commits, 2);
    assert.equal(store.state.receipts.size, 2);
    assert.equal(store.state.revision, 9n);
    assert.equal(store.state.elements.get("a").value, "one");
    assert.equal(store.state.elements.get("b").value, "two");

    const before = structuredClone(store.state);
    await expectAccepted(store, first, 8n);
    await expectAccepted(store, second, 9n);
    for (const [intent, other] of [
      [first, second],
      [second, first],
    ]) {
      assert.deepEqual(await sequence(store, { ...intent, digest: other.digest }), {
        status: "idempotency_conflict",
      });
    }
    assert.deepEqual(store.state, before);
  });
}

test("update advances the element revision and delete leaves a cleared tombstone", async () => {
  const store = board();
  await expectAccepted(store, command("add", "a", "create", 0n, "one"), 8n);
  await expectAccepted(store, command("edit", "a", "update", 1n, "two"), 9n);
  assert.equal(store.state.revision, 9n);
  assert.deepEqual(store.state.elements.get("a"), { revision: 2n, deleted: false, value: "two" });

  await expectAccepted(store, command("remove", "a", "delete", 2n, "discard"), 10n);
  assert.equal(store.state.revision, 10n);
  assert.equal(store.state.commits, 3);
  assert.equal(store.state.receipts.size, 3);
  assert.deepEqual(store.state.elements.get("a"), { revision: 3n, deleted: true, value: "" });

  const before = structuredClone(store.state);
  for (const expected of [2n, 3n]) {
    const update = command(`revive-${expected}`, "a", "update", expected, "three");
    assert.deepEqual(await sequence(store, { ...update, base: 10n }), { status: "conflict" });
    assert.deepEqual(store.state, before);
  }
});
