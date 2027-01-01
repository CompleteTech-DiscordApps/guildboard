import assert from "node:assert/strict";
import test from "node:test";

import {
  createFixtureSqlTransactionHooks,
  FixtureSqlCallbackError,
} from "../support/fixture-sql-transaction-hooks.mjs";

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

test("commit confirmation pauses at the injected barrier and dispatches in order exactly once", async () => {
  const barrier = deferred();
  const calls = [];
  const hooks = createFixtureSqlTransactionHooks({ beforeDispatch: () => barrier.promise });
  hooks.register(() => calls.push("first"));
  hooks.register(() => calls.push("second"));

  const committing = hooks.confirmCommit();
  assert.equal(hooks.state, "commit_confirmed");
  await Promise.resolve();
  assert.deepEqual(calls, []);
  assert.equal(hooks.confirmCommit(), committing);

  barrier.resolve();
  assert.deepEqual(await committing, { outcome: "committed", dispatched: 2 });
  assert.deepEqual(calls, ["first", "second"]);
  assert.equal(hooks.state, "committed");
  assert.equal(await hooks.confirmCommit(), await committing);
  assert.deepEqual(calls, ["first", "second"]);
  assert.throws(() => hooks.register(() => {}), /outcome is committed/);
});

test("callbacks registered during draining run in order before commit completes", async () => {
  const calls = [];
  const hooks = createFixtureSqlTransactionHooks();
  hooks.register(async () => {
    calls.push("first:start");
    await Promise.resolve();
    hooks.register(() => calls.push("third"));
    calls.push("first:end");
  });
  hooks.register(() => calls.push("second"));

  const result = await hooks.confirmCommit();
  assert.deepEqual(calls, ["first:start", "first:end", "second", "third"]);
  assert.deepEqual(result, { outcome: "committed", dispatched: 3 });
});

test("rollback suppresses registered callbacks and prevents later registration", () => {
  const calls = [];
  const hooks = createFixtureSqlTransactionHooks();
  hooks.register(() => calls.push("must not run"));

  assert.deepEqual(hooks.confirmRollback(), { outcome: "rolled_back", suppressed: 1 });
  assert.deepEqual(calls, []);
  assert.throws(() => hooks.register(() => {}), /outcome is rolled_back/);
  assert.throws(() => hooks.confirmCommit(), /Cannot confirm commit/);
});

test("unknown outcome does not publish callbacks and can later resolve to rollback", () => {
  const calls = [];
  const hooks = createFixtureSqlTransactionHooks();
  hooks.register(() => calls.push("first"));

  assert.deepEqual(hooks.markOutcomeUnknown(), { outcome: "unknown", callbacksPending: 1 });
  hooks.register(() => calls.push("second"));
  assert.equal(hooks.state, "unknown");
  assert.deepEqual(calls, []);
  assert.deepEqual(hooks.confirmRollback(), { outcome: "rolled_back", suppressed: 2 });
  assert.deepEqual(calls, []);
});

test("unknown outcome can later resolve to commit and dispatch its queued callbacks", async () => {
  const calls = [];
  const hooks = createFixtureSqlTransactionHooks();
  hooks.register(() => calls.push("registered first"));
  hooks.markOutcomeUnknown();
  hooks.register(() => calls.push("registered while unknown"));

  assert.deepEqual(await hooks.confirmCommit(), { outcome: "committed", dispatched: 2 });
  assert.deepEqual(calls, ["registered first", "registered while unknown"]);
});

test("one callback failure is observable after commit while remaining callbacks still run", async () => {
  const calls = [];
  const failure = new Error("fixture callback fault");
  const hooks = createFixtureSqlTransactionHooks();
  hooks.register(() => calls.push("first"));
  hooks.register(() => {
    calls.push("failed");
    throw failure;
  });
  hooks.register(() => calls.push("last"));

  await assert.rejects(hooks.confirmCommit(), (error) => {
    assert.ok(error instanceof FixtureSqlCallbackError);
    assert.equal(error.errors.length, 1);
    assert.equal(error.errors[0], failure);
    assert.deepEqual(error.callbackIndexes, [1]);
    return true;
  });
  assert.equal(hooks.state, "committed");
  assert.deepEqual(calls, ["first", "failed", "last"]);
});

test("separate connection coordinators isolate callback queues and outcomes", async () => {
  const calls = [];
  const first = createFixtureSqlTransactionHooks();
  const second = createFixtureSqlTransactionHooks();
  first.register(() => calls.push("first connection"));
  second.register(() => calls.push("second connection"));

  second.markOutcomeUnknown();
  assert.deepEqual(await first.confirmCommit(), { outcome: "committed", dispatched: 1 });
  assert.deepEqual(calls, ["first connection"]);
  assert.equal(second.state, "unknown");
  assert.deepEqual(await second.confirmCommit(), { outcome: "committed", dispatched: 1 });
  assert.deepEqual(calls, ["first connection", "second connection"]);
});

test("disposing with a pending barrier promptly suppresses callbacks", async () => {
  const barrier = deferred();
  const calls = [];
  const hooks = createFixtureSqlTransactionHooks({ beforeDispatch: () => barrier.promise });
  hooks.register(() => calls.push("must not run"));
  const committing = hooks.confirmCommit();

  await Promise.resolve();
  hooks.dispose();
  hooks.dispose();
  assert.deepEqual(await committing, { outcome: "disposed", dispatched: 0 });
  barrier.resolve();
  await Promise.resolve();
  assert.deepEqual(calls, []);
  assert.equal(hooks.state, "disposed");
  assert.throws(() => hooks.register(() => {}), /outcome is disposed/);
});

test("rejects invalid callbacks and barriers before any transaction state change", () => {
  assert.throws(() => createFixtureSqlTransactionHooks({ beforeDispatch: 1 }), TypeError);
  const hooks = createFixtureSqlTransactionHooks();
  assert.throws(() => hooks.register(null), TypeError);
  assert.equal(hooks.state, "registering");
});
