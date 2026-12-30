import assert from "node:assert/strict";
import test from "node:test";
import { sequence } from "../../packages/collaboration/src/sequencer.ts";

const initial = () => ({
  lineage: "lineage-1",
  revision: 2n,
  elements: new Map([
    ["a", { revision: 1n, deleted: false, value: "a0" }],
    ["b", { revision: 1n, deleted: false, value: "b0" }],
    ["c", { revision: 1n, deleted: false, value: "c0" }],
  ]),
  receipts: new Map(),
  commits: [],
});

function instrumentedStore(state) {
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
          const [scope, lineage, operation] = JSON.parse(key);
          const recorded = changes.map(({ id, ...record }) => ({ id, ...record }));
          state.commits.push({ scope, lineage, operation, digest, revision, changes: recorded });
          state.revision = revision;
          state.receipts.set(key, { digest, revision });
          for (const { id, ...record } of recorded) state.elements.set(id, record);
        },
      }),
  };
}

function intent({ author, operation, id, op, expected, value }) {
  return {
    author,
    operation,
    scope: `guild/board/${author}`,
    lineage: "lineage-1",
    digest: `digest-${author}-${operation}`,
    base: 2n,
    changes: [{ id, op, expected, value }],
  };
}

// This reference applies the declared preconditions directly to its own state.
// It deliberately does not call sequence or reuse the instrumented transaction.
function serialReference(operations) {
  const state = initial();
  const commits = [];
  const receipts = new Map();
  const outcomes = [];
  for (const operation of operations) {
    const key = JSON.stringify([operation.scope, operation.lineage, operation.operation]);
    const prior = receipts.get(key);
    if (prior) {
      outcomes.push(
        prior.digest === operation.digest
          ? { status: "accepted", revision: prior.revision }
          : { status: "idempotency_conflict" },
      );
      continue;
    }
    if (operation.lineage !== state.lineage || operation.base > state.revision) {
      outcomes.push({ status: "conflict" });
      continue;
    }
    const candidate = [];
    let legal = true;
    for (const change of operation.changes) {
      const current = state.elements.get(change.id);
      if (change.op === "create") {
        if (change.expected !== 0n || current) legal = false;
        else candidate.push({ id: change.id, revision: 1n, deleted: false, value: change.value });
      } else if (!current || current.deleted || current.revision !== change.expected) {
        legal = false;
      } else {
        candidate.push({
          id: change.id,
          revision: current.revision + 1n,
          deleted: change.op === "delete",
          value: change.op === "delete" ? "" : change.value,
        });
      }
    }
    if (!legal) {
      outcomes.push({ status: "conflict" });
      continue;
    }
    const revision = state.revision + 1n;
    commits.push({
      scope: operation.scope,
      lineage: operation.lineage,
      operation: operation.operation,
      digest: operation.digest,
      revision,
      changes: candidate,
    });
    state.revision = revision;
    receipts.set(key, { digest: operation.digest, revision });
    for (const change of candidate) {
      const { id, ...record } = change;
      state.elements.set(id, record);
    }
    outcomes.push({ status: "accepted", revision });
  }
  return { commits, outcomes, revision: state.revision, elements: state.elements };
}

function permutations(items, before = []) {
  if (items.length === 0) return [before];
  return items.flatMap((item, index) =>
    permutations(items.filter((_, other) => other !== index), [...before, item]),
  );
}

function legalOrders(items, dependencies) {
  return permutations(items).filter((order) =>
    dependencies.every(([first, next]) => order.indexOf(first) < order.indexOf(next)),
  );
}

const twoAuthor = [
  intent({ author: "alice", operation: "edit-a", id: "a", op: "update", expected: 1n, value: "a1" }),
  intent({ author: "bob", operation: "edit-b", id: "b", op: "update", expected: 1n, value: "b1" }),
  intent({ author: "bob", operation: "delete-b", id: "b", op: "delete", expected: 2n, value: "ignored" }),
];
const threeAuthor = [
  intent({ author: "alice", operation: "shared-a1", id: "a", op: "update", expected: 1n, value: "a-alice" }),
  intent({ author: "bob", operation: "shared-a1", id: "a", op: "update", expected: 1n, value: "a-bob" }),
  intent({ author: "cara", operation: "edit-c", id: "c", op: "update", expected: 1n, value: "c1" }),
  intent({ author: "cara", operation: "delete-c", id: "c", op: "delete", expected: 2n, value: "ignored" }),
];

const schedules = [
  ...legalOrders(twoAuthor, [[twoAuthor[1], twoAuthor[2]]]).map((order, index) => ({
    id: `two-authors-distinct-${index + 1}`,
    operations: order,
    retry: twoAuthor[2],
  })),
  ...legalOrders(threeAuthor, [[threeAuthor[2], threeAuthor[3]]]).map((order, index) => ({
    id: `three-authors-shared-${index + 1}`,
    operations: order,
    retry: threeAuthor[0],
  })),
];

for (const schedule of schedules) {
  test(`serial history oracle ${schedule.id}`, async () => {
    const expected = serialReference([...schedule.operations, schedule.retry]);
    const store = instrumentedStore(initial());
    const actualOutcomes = [];
    for (const operation of [...schedule.operations, schedule.retry]) {
      const { author, ...command } = operation;
      actualOutcomes.push(await sequence(store, command));
    }
    assert.deepEqual(actualOutcomes, expected.outcomes, `outcomes for ${schedule.id}`);
    assert.deepEqual(store.state.commits, expected.commits, `complete commit history for ${schedule.id}`);
    assert.equal(store.state.revision, expected.revision, `board revision for ${schedule.id}`);
    assert.deepEqual(store.state.elements, expected.elements, `final elements for ${schedule.id}`);
  });
}

test("the oracle rejects a lost intermediate commit even when the final scene matches", () => {
  const history = [twoAuthor[1], twoAuthor[2]];
  const expected = serialReference(history);
  const corrupted = structuredClone(expected.commits);
  corrupted.splice(0, 1);
  const replayed = initial();
  for (const commit of corrupted) {
    replayed.revision = commit.revision;
    for (const { id, ...record } of commit.changes) replayed.elements.set(id, record);
  }
  assert.deepEqual(
    { revision: replayed.revision, elements: replayed.elements },
    { revision: expected.revision, elements: expected.elements },
    "the corrupted history reconstructs the exact final scene",
  );
  assert.notDeepEqual(corrupted, expected.commits, "the missing update remains visible in the trace");
  assert.equal(corrupted.at(-1).changes[0].deleted, true);
  assert.equal(expected.elements.get("b").deleted, true);
  assert.equal(expected.elements.get("b").revision, 3n);
});
