import assert from "node:assert/strict";
import test from "node:test";
import { sequence } from "../../packages/collaboration/src/sequencer.ts";

const SAFE = 9007199254740991n;
const U64_MAX = 18446744073709551615n;
const U64_LAST_TWO = [18446744073709551613n, 18446744073709551614n];

function makeStore({ revision = 7n, elements = [] } = {}) {
  const state = {
    lineage: "lineage-1",
    revision,
    elements: new Map(
      elements.map(([id, elementRevision]) => [
        id,
        { revision: elementRevision, deleted: false, value: `${id}-before` },
      ]),
    ),
    receipts: new Map(),
    commits: [],
  };
  let transactionEntries = 0;
  const store = {
    state,
    get transactionEntries() {
      return transactionEntries;
    },
    releaseResult: async (result) => result,
    transact: async (run) => {
      transactionEntries++;
      return run({
        authorizeRead: async () => true,
        authorizeWrite: async () => true,
        receipt: async (key) => state.receipts.get(key),
        head: async () => ({ lineage: state.lineage, revision: state.revision }),
        element: async (id) => state.elements.get(id),
        validateCandidate: async () => true,
        commit: async (key, digest, revision, changes) => {
          state.commits.push({ key, digest, revision, changes: structuredClone(changes) });
          state.revision = revision;
          state.receipts.set(key, { digest, revision });
          for (const { id, ...record } of changes) state.elements.set(id, record);
        },
      });
    },
  };
  return store;
}

function command(operation, changes, base = 7n) {
  return {
    scope: "guild/board/actor",
    lineage: "lineage-1",
    operation,
    digest: `digest-${operation}`,
    base,
    changes,
  };
}

const update = (id, expected, value = `${id}-after`) => ({
  id,
  op: "update",
  expected,
  value,
});

function independentExpectedIncrement(value) {
  return BigInt(value.toString()) + 1n;
}

function stateSnapshot(state) {
  return structuredClone(state);
}

test("board and element counters increment exactly above the safe-integer limit", async () => {
  for (const start of [SAFE, U64_LAST_TWO[0]]) {
    const store = makeStore({ revision: start, elements: [["e", 4n]] });
    const result = await sequence(store, command(`board-${start}`, [update("e", 4n)], start));
    assert.deepEqual(result, { status: "accepted", revision: independentExpectedIncrement(start) });
    assert.equal(store.state.revision, independentExpectedIncrement(start));
    assert.equal(store.state.elements.get("e").revision, 5n);
    assert.equal(store.state.commits.length, 1);
  }

  for (const start of [SAFE, U64_LAST_TWO[0]]) {
    const store = makeStore({ revision: 12n, elements: [["e", start]] });
    const result = await sequence(store, command(`element-${start}`, [update("e", start)], 12n));
    assert.deepEqual(result, { status: "accepted", revision: 13n });
    assert.equal(store.state.elements.get("e").revision, independentExpectedIncrement(start));
    assert.equal(store.state.commits.length, 1);
  }
});

test("each counter can make its final increment to uint64 max, retain its receipt, then refuse fresh work", async () => {
  for (const counter of ["board", "element"]) {
    const store = makeStore({
      revision: counter === "board" ? U64_LAST_TWO[1] : 12n,
      elements: [["e", counter === "element" ? U64_LAST_TWO[1] : 4n]],
    });
    const base = counter === "board" ? U64_LAST_TWO[1] : 12n;
    const first = command(`last-${counter}-increment`, [
      update("e", counter === "element" ? U64_LAST_TWO[1] : 4n),
    ], base);

    assert.deepEqual(await sequence(store, first), { status: "accepted", revision: counter === "board" ? U64_MAX : 13n });
    if (counter === "element") assert.equal(store.state.elements.get("e").revision, U64_MAX);
    else assert.equal(store.state.revision, U64_MAX);
    assert.equal(store.state.commits.length, 1);

    const afterCommit = stateSnapshot(store.state);
    assert.deepEqual(await sequence(store, first), {
      status: "accepted",
      revision: counter === "board" ? U64_MAX : 13n,
    });
    assert.deepEqual(store.state, afterCommit, "retry of retained receipt performs no write");

    const fresh = command(
      `fresh-${counter}-work`,
      [update("e", counter === "element" ? U64_MAX : 5n)],
      counter === "board" ? U64_MAX : 13n,
    );
    assert.deepEqual(await sequence(store, fresh), { status: "unavailable" });
    assert.deepEqual(store.state, afterCommit, "exhausted fresh work performs no write");
  }
});

test("an exhausted element refuses a compound at every position without changing prior records", async () => {
  for (const exhaustedIndex of [0, 1, 2]) {
    const ids = ["a", "b", "c"];
    const store = makeStore({
      revision: 30n,
      elements: ids.map((id, index) => [id, index === exhaustedIndex ? U64_MAX : BigInt(index + 2)]),
    });
    const changes = ids.map((id, index) =>
      update(id, index === exhaustedIndex ? U64_MAX : BigInt(index + 2), `${id}-new`),
    );
    const before = stateSnapshot(store.state);

    assert.deepEqual(
      await sequence(store, command(`compound-exhausted-${exhaustedIndex}`, changes, 30n)),
      { status: "unavailable" },
    );
    assert.deepEqual(store.state, before, `position ${exhaustedIndex} leaves board, receipts, commits, and records unchanged`);
  }
});

test("out-of-range bigint and non-bigint command counters are rejected before transaction entry", async () => {
  const candidates = [
    { command: command("negative-base", [update("e", 0n)], -1n), field: "base" },
    { command: command("large-base", [update("e", 0n)], U64_MAX + 1n), field: "base" },
    { command: { ...command("number-base", [update("e", 0n)]), base: Number.MAX_SAFE_INTEGER }, field: "base" },
    { command: command("negative-element", [update("e", -1n)]), field: "expected" },
    { command: command("large-element", [update("e", U64_MAX + 1n)]), field: "expected" },
    {
      command: command("number-element", [{ ...update("e", 0n), expected: Number.MAX_SAFE_INTEGER }]),
      field: "expected",
    },
  ];

  for (const { command: invalid, field } of candidates) {
    const store = makeStore();
    assert.deepEqual(await sequence(store, invalid), { status: "invalid" }, field);
    assert.equal(store.transactionEntries, 0, `${field} validation must precede transaction entry`);
    assert.deepEqual(store.state.commits, []);
  }
});
