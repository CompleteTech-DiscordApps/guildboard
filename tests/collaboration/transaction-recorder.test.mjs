import assert from "node:assert/strict";
import test from "node:test";
import { sequence } from "../../packages/collaboration/src/sequencer.ts";
import { createTransactionRecorder } from "../support/transaction-recorder.mjs";

function store(overrides = {}) {
  return {
    transact: async (run) => run({
      authorizeRead: async () => true,
      authorizeWrite: async () => true,
      receipt: async () => undefined,
      head: async () => ({ lineage: "lineage", revision: 0n }),
      element: async () => undefined,
      validateCandidate: async () => true,
      commit: async () => {},
      ...overrides.tx,
    }),
    releaseResult: async (result) => result,
    ...overrides.store,
  };
}

function command(operation = "operation") {
  return {
    scope: "synthetic-scope",
    lineage: "lineage",
    operation,
    digest: "synthetic-digest",
    base: 0n,
    changes: [{ id: "element", op: "create", expected: 0n, value: "synthetic-content" }],
  };
}

const labels = (trace) => trace.events.map(({ event, outcome }) => `${event}:${outcome}`);

test("records the ordered Store path without retaining inputs or confusing callback with durable commit", async () => {
  const recorder = createTransactionRecorder(store());
  const result = await sequence(recorder.store, command());
  assert.deepEqual(result, { status: "accepted", revision: 1n });
  assert.deepEqual(labels(recorder.trace()), [
    "transaction_start:started",
    "authorize_read:started", "authorize_read:allowed",
    "receipt_read:started", "receipt_read:miss",
    "head_read:started", "head_read:returned",
    "authorize_write:started", "authorize_write:allowed",
    "element_read:started", "element_read:miss",
    "candidate_validation:started", "candidate_validation:valid",
    "commit_callback:started", "commit_callback:returned",
    "transaction_settlement:fulfilled",
    "result_release:started", "result_release:returned",
  ]);
  assert.equal(JSON.stringify(recorder.trace()).includes("synthetic-"), false);
  assert.equal(JSON.stringify(recorder.trace()).includes("synthetic-content"), false);
});

test("overlapping transactions get distinct local IDs and preserve per-result release association", async () => {
  let unlock;
  const gate = new Promise((resolve) => { unlock = resolve; });
  const recorder = createTransactionRecorder(store({
    store: {
      transact: async (run) => {
        await gate;
        return run({
          authorizeRead: async () => false,
          authorizeWrite: async () => true,
          receipt: async () => undefined,
          head: async () => ({ lineage: "lineage", revision: 0n }),
          element: async () => undefined,
          validateCandidate: async () => true,
          commit: async () => {},
        });
      },
    },
  }));
  const one = sequence(recorder.store, command("one"));
  const two = sequence(recorder.store, command("two"));
  unlock();
  assert.deepEqual(await Promise.all([one, two]), [
    { status: "denied" }, { status: "denied" },
  ]);
  const ids = new Set(recorder.trace().events.map((event) => event.transaction));
  assert.deepEqual([...ids], ["tx-1", "tx-2"]);
  assert.equal(recorder.trace().events.filter((event) => event.event === "result_release").length, 0);
});

test("read denial records authorization and transaction settlement without later reads or release", async () => {
  const recorder = createTransactionRecorder(store({ tx: { authorizeRead: async () => false } }));
  assert.deepEqual(await sequence(recorder.store, command()), { status: "denied" });
  assert.deepEqual(labels(recorder.trace()), [
    "transaction_start:started",
    "authorize_read:started", "authorize_read:denied",
    "transaction_settlement:fulfilled",
  ]);
});

test("synchronous throws and rejected promises keep their exact error identities", async () => {
  const syncError = new Error("sync secret");
  const sync = createTransactionRecorder(store({ store: { transact() { throw syncError; } } }));
  assert.throws(() => sync.store.transact(() => {}), (error) => error === syncError);
  assert.deepEqual(labels(sync.trace()), ["transaction_start:started", "transaction_settlement:threw"]);

  const rejection = new Error("async secret");
  const asyncRecorder = createTransactionRecorder(store({
    tx: { authorizeRead: () => Promise.reject(rejection) },
  }));
  await assert.rejects(
    asyncRecorder.store.transact((tx) => tx.authorizeRead()),
    (error) => error === rejection,
  );
  assert.equal(labels(asyncRecorder.trace()).includes("authorize_read:rejected"), true);
  assert.equal(labels(asyncRecorder.trace()).at(-1), "transaction_settlement:rejected");
  assert.equal(JSON.stringify(asyncRecorder.trace()).includes("async secret"), false);
});

test("a successful commit callback followed by transaction failure is recorded as failure", async () => {
  const failure = new Error("transaction secret");
  const recorder = createTransactionRecorder(store({
    store: {
      transact: async (run) => {
        await run({
          authorizeRead: async () => true,
          authorizeWrite: async () => true,
          receipt: async () => undefined,
          head: async () => ({ lineage: "lineage", revision: 0n }),
          element: async () => undefined,
          validateCandidate: async () => true,
          commit: async () => {},
        });
        throw failure;
      },
    },
  }));
  assert.deepEqual(await sequence(recorder.store, command()), { status: "unavailable" });
  assert.equal(labels(recorder.trace()).includes("commit_callback:returned"), true);
  assert.equal(labels(recorder.trace()).at(-1), "transaction_settlement:rejected");
  assert.equal(labels(recorder.trace()).includes("result_release:started"), false);
});

test("late release rejection and synchronous release throw preserve error identity", async () => {
  const failure = new Error("release secret");
  const recorder = createTransactionRecorder(store({
    store: { releaseResult: async () => Promise.reject(failure) },
  }));
  assert.deepEqual(await sequence(recorder.store, command()), { status: "unavailable" });
  assert.equal(labels(recorder.trace()).at(-1), "result_release:rejected");
  assert.equal(JSON.stringify(recorder.trace()).includes("release secret"), false);

  const syncFailure = new Error("release sync secret");
  const direct = createTransactionRecorder(store({ store: { releaseResult() { throw syncFailure; } } }));
  assert.throws(() => direct.store.releaseResult({ status: "denied" }), (error) => error === syncFailure);
  assert.equal(JSON.stringify(direct.trace()).includes("release sync secret"), false);
});

test("trace exhaustion remains bounded and reports that observations were dropped", async () => {
  const recorder = createTransactionRecorder(store(), { limit: 3 });
  await sequence(recorder.store, command());
  const trace = recorder.trace();
  assert.equal(trace.events.length, 3);
  assert.equal(trace.exhausted, true);
  assert.equal(trace.events.every((event) => Object.keys(event).sort().join(",") === "event,outcome,transaction"), true);
});

test("transaction and release wrappers preserve returned value identities", async () => {
  const transactionValue = { status: "opaque" };
  const releasedValue = { status: "released" };
  const recorder = createTransactionRecorder(store({
    store: {
      transact: async () => transactionValue,
      releaseResult: async () => releasedValue,
    },
  }));
  const actualTransactionValue = await recorder.store.transact(() => {});
  assert.equal(actualTransactionValue, transactionValue);
  const actualReleasedValue = await recorder.store.releaseResult(transactionValue);
  assert.equal(actualReleasedValue, releasedValue);
});
