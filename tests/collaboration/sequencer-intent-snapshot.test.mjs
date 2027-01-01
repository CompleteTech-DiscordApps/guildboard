import assert from "node:assert/strict";
import test from "node:test";
import { sequence } from "@guildboard/collaboration";

function gate() {
  let open;
  let reached;
  const entered = new Promise((resolve) => {
    reached = resolve;
  });
  const waiting = new Promise((resolve) => {
    open = resolve;
  });
  return { arrived: reached, entered, open, waiting };
}

function intent(
  changes = [
    { id: "alpha", expected: 0n, op: "create", value: "first" },
    { id: "beta", expected: 0n, op: "create", value: "second" },
  ],
) {
  return {
    scope: "guild/board/alice",
    lineage: "original",
    operation: "intent-1",
    digest: "digest-1",
    base: 0n,
    changes,
  };
}

function memoryStore(pauseAt) {
  const state = {
    revision: 0n,
    lineage: "original",
    elements: new Map(),
    receipts: new Map(),
    calls: [],
  };
  const pause = gate();
  let tail = Promise.resolve();
  const store = {
    state,
    pause,
    releaseResult: async (result) => result,
    transact: (run) => {
      const current = tail.then(() =>
        run({
          authorizeRead: async () => {
            state.calls.push(["authorizeRead"]);
            if (pauseAt === "authorizeRead") {
              pause.arrived();
              await pause.waiting;
            }
            return true;
          },
          authorizeWrite: async () => {
            state.calls.push(["authorizeWrite"]);
            return true;
          },
          receipt: async (key) => {
            state.calls.push(["receipt", key]);
            if (pauseAt === "receipt") {
              pause.arrived();
              await pause.waiting;
            }
            return state.receipts.get(key);
          },
          head: async () => {
            state.calls.push(["head"]);
            return { revision: state.revision, lineage: state.lineage };
          },
          element: async (id) => {
            state.calls.push(["element", id]);
            return state.elements.get(id);
          },
          validateCandidate: async (changes) => {
            state.calls.push(["validateCandidate", changes.map((change) => ({ ...change }))]);
            if (pauseAt === "validateCandidate") {
              pause.arrived();
              await pause.waiting;
            }
            return true;
          },
          commit: async (key, digest, revision, changes) => {
            state.calls.push([
              "commit",
              key,
              digest,
              revision,
              changes.map((change) => ({ ...change })),
            ]);
            state.revision = revision;
            state.receipts.set(key, { digest, revision });
            for (const { id, ...record } of changes) state.elements.set(id, record);
          },
        }),
      );
      tail = current.then(
        () => undefined,
        () => undefined,
      );
      return current;
    },
  };
  return store;
}

function recycle(caller) {
  caller.scope = "guild/other-board/bob";
  caller.lineage = "replacement-lineage";
  caller.operation = "replacement-operation";
  caller.digest = "replacement-digest";
  caller.base = 99n;
  caller.changes[0].id = "replaced-first";
  caller.changes[0].expected = 77n;
  caller.changes[0].op = "delete";
  caller.changes[0].value = "replaced-value";
  caller.changes = [{ id: "replacement-array", expected: 0n, op: "create", value: "replacement" }];
}

const originalKey = JSON.stringify(["guild/board/alice", "original", "intent-1"]);
const expectedChanges = [
  { id: "alpha", revision: 1n, deleted: false, value: "first" },
  { id: "beta", revision: 1n, deleted: false, value: "second" },
];

for (const pauseAt of ["authorizeRead", "receipt", "validateCandidate"]) {
  test(`sequence snapshots identity, digest, elements, and order before ${pauseAt} awaits`, async () => {
    const store = memoryStore(pauseAt);
    const caller = intent();
    const pending = sequence(store, caller);

    await store.pause.entered;
    recycle(caller);
    store.pause.open();

    assert.deepEqual(await pending, { status: "accepted", revision: 1n });
    assert.deepEqual(store.state.calls[1], ["receipt", originalKey]);
    const validation = store.state.calls.find(([name]) => name === "validateCandidate");
    assert.deepEqual(validation[1], expectedChanges);
    const commit = store.state.calls.find(([name]) => name === "commit");
    assert.deepEqual(commit, ["commit", originalKey, "digest-1", 1n, expectedChanges]);
    assert.equal(store.state.receipts.get(originalKey).digest, "digest-1");
    assert.equal(store.state.receipts.get(originalKey).revision, 1n);
    assert.deepEqual(
      [...store.state.elements],
      [
        ["alpha", { revision: 1n, deleted: false, value: "first" }],
        ["beta", { revision: 1n, deleted: false, value: "second" }],
      ],
    );
    assert.equal(store.state.elements.has("replacement-array"), false);
  });
}

test("overlapping invocations sharing an array keep separate snapshots and pristine retry returns the receipt", async () => {
  const store = memoryStore("authorizeRead");
  const shared = [
    { id: "left", expected: 0n, op: "create", value: "left-value" },
    { id: "right", expected: 0n, op: "create", value: "right-value" },
  ];
  const firstIntent = intent(shared);
  firstIntent.operation = "overlap-one";
  firstIntent.digest = "overlap-digest-one";
  const secondIntent = intent(shared);
  secondIntent.operation = "overlap-two";
  secondIntent.digest = "overlap-digest-two";

  const first = sequence(store, firstIntent);
  const second = sequence(store, secondIntent);
  await store.pause.entered;
  shared[0].id = "mutated-left";
  shared[0].value = "mutated-left-value";
  shared[1].id = "mutated-right";
  shared[1].value = "mutated-right-value";
  shared.reverse();
  shared.push({ id: "added", expected: 0n, op: "create", value: "added-value" });
  store.pause.open();

  assert.deepEqual(await Promise.all([first, second]), [
    { status: "accepted", revision: 1n },
    { status: "conflict" },
  ]);
  assert.deepEqual(
    [...store.state.elements],
    [
      ["left", { revision: 1n, deleted: false, value: "left-value" }],
      ["right", { revision: 1n, deleted: false, value: "right-value" }],
    ],
  );
  const commits = store.state.calls.filter(([name]) => name === "commit");
  assert.deepEqual(commits, [
    [
      "commit",
      JSON.stringify(["guild/board/alice", "original", "overlap-one"]),
      "overlap-digest-one",
      1n,
      [
        { id: "left", revision: 1n, deleted: false, value: "left-value" },
        { id: "right", revision: 1n, deleted: false, value: "right-value" },
      ],
    ],
  ]);
  assert.deepEqual(
    store.state.calls.filter(([name]) => name === "element").map(([, id]) => id),
    ["left", "right", "left"],
  );

  const retry = intent([
    { id: "left", expected: 0n, op: "create", value: "left-value" },
    { id: "right", expected: 0n, op: "create", value: "right-value" },
  ]);
  retry.operation = "overlap-one";
  retry.digest = "overlap-digest-one";
  const beforeRetry = {
    revision: store.state.revision,
    lineage: store.state.lineage,
    elements: structuredClone(store.state.elements),
    receipts: structuredClone(store.state.receipts),
  };
  assert.deepEqual(await sequence(store, retry), { status: "accepted", revision: 1n });
  assert.equal(store.state.calls.filter(([name]) => name === "commit").length, 1);
  assert.deepEqual(
    {
      revision: store.state.revision,
      lineage: store.state.lineage,
      elements: store.state.elements,
      receipts: store.state.receipts,
    },
    beforeRetry,
  );
});
