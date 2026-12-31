import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import { test } from "node:test";
import { createGracefulShutdownCoordinator } from "../../apps/api/src/graceful-shutdown.ts";
import { sequence } from "../../packages/collaboration/src/sequencer.ts";

const command = {
  scope: "guild/board/editor",
  lineage: "lineage-a",
  operation: "op-1",
  digest: "digest-1",
  base: 0n,
  changes: [{ id: "element-1", expected: 0n, op: "create", value: "ink" }],
};

function deferred() {
  return Promise.withResolvers();
}

function initialState() {
  return { revision: 0n, lineage: "lineage-a", elements: new Map(), receipts: new Map() };
}

function fakeStore(state, options = {}) {
  const calls = { transactions: 0, commits: 0, releases: 0 };
  return {
    calls,
    store: {
      transact: async (run) => {
        calls.transactions++;
        return run({
          authorizeRead: async () => true,
          authorizeWrite: async () => true,
          receipt: async (key) => state.receipts.get(key),
          head: async () => ({ revision: state.revision, lineage: state.lineage }),
          element: async (id) => state.elements.get(id),
          validateCandidate: async () => true,
          commit: async (key, digest, revision, changes) => {
            calls.commits++;
            options.commitStarted?.resolve();
            await options.commitBarrier?.promise;
            state.revision = revision;
            state.receipts.set(key, { digest, revision });
            for (const { id, ...value } of changes) state.elements.set(id, value);
            options.committed?.resolve();
          },
        });
      },
      releaseResult: async (result) => {
        calls.releases++;
        options.releaseStarted?.resolve();
        await options.releaseBarrier?.promise;
        if (options.loseResult) throw new Error("result lost after commit");
        return result;
      },
    },
  };
}

function coordinator(drainMs = 60_000) {
  return createGracefulShutdownCoordinator({
    drainMs,
    reconnectMs: 60_000,
    flushMs: 60_000,
    closeSocketsWithReconnectGuidance() {},
    flushTelemetry() {},
  });
}

function committedView(state) {
  return structuredClone(state);
}

test("shutdown drains an admitted sequence through commit and result release", async () => {
  const state = initialState();
  const commitBarrier = deferred();
  const releaseBarrier = deferred();
  const commitStarted = deferred();
  const committed = deferred();
  const releaseStarted = deferred();
  const fake = fakeStore(state, {
    commitBarrier,
    releaseBarrier,
    commitStarted,
    committed,
    releaseStarted,
  });
  const instance = coordinator();
  const admitted = instance.admit(() => sequence(fake.store, command));
  assert.equal(admitted.admitted, true);
  await commitStarted.promise;

  const shutdown = instance.shutdown();
  assert.equal(instance.isAcceptingWork(), false);
  assert.deepEqual(instance.admit(() => assert.fail("stopped admission ran")), { admitted: false });
  commitBarrier.resolve();
  await committed.promise;
  await releaseStarted.promise;
  releaseBarrier.resolve();

  assert.deepEqual(await admitted.completion, { status: "accepted", revision: 1n });
  assert.deepEqual((await shutdown).drain, {
    outcome: "settled",
    pendingOperations: 0,
    failedOperations: 0,
  });
  assert.equal(state.revision, 1n);
  assert.equal(state.receipts.size, 1);
  assert.equal(fake.calls.commits, 1);
});

test("a lost post-commit result retries from committed fixture state without another revision", async () => {
  const state = initialState();
  const commitBarrier = deferred();
  const committed = deferred();
  const commitStarted = deferred();
  const releaseStarted = deferred();
  const fake = fakeStore(state, {
    commitBarrier,
    committed,
    commitStarted,
    releaseStarted,
    loseResult: true,
  });
  const instance = coordinator();
  const admitted = instance.admit(() => sequence(fake.store, command));
  await commitStarted.promise;
  const shutdown = instance.shutdown();
  commitBarrier.resolve();
  await committed.promise;
  await releaseStarted.promise;
  assert.deepEqual(await admitted.completion, { status: "unavailable" });
  assert.equal((await shutdown).drain.outcome, "settled");

  const replacementState = committedView(state);
  const replacement = fakeStore(replacementState);
  const next = coordinator();
  const retry = next.admit(() => sequence(replacement.store, command));
  assert.equal(retry.admitted, true);
  assert.deepEqual(await retry.completion, { status: "accepted", revision: 1n });
  assert.equal(replacement.calls.commits, 0);
  assert.equal(replacementState.revision, 1n);
  assert.equal(replacementState.receipts.size, 1);
  await next.shutdown();
});

test("drain deadline allows late completion and receipt retry", async (context) => {
  context.mock.timers.enable({ apis: ["setTimeout"] });
  let now = 0;
  context.mock.method(performance, "now", () => now);
  const state = initialState();
  const commitBarrier = deferred();
  const releaseBarrier = deferred();
  const commitStarted = deferred();
  const committed = deferred();
  const releaseStarted = deferred();
  const fake = fakeStore(state, {
    commitBarrier,
    releaseBarrier,
    commitStarted,
    committed,
    releaseStarted,
  });
  const instance = coordinator(100);
  const admitted = instance.admit(() => sequence(fake.store, command));
  await commitStarted.promise;
  const shutdown = instance.shutdown();
  commitBarrier.resolve();
  await committed.promise;
  await releaseStarted.promise;
  now = 100;
  context.mock.timers.tick(100);

  const result = await shutdown;
  assert.deepEqual(result.drain, {
    outcome: "deadline-elapsed",
    pendingOperations: 1,
    failedOperations: 0,
  });
  const replacementState = committedView(state);
  const replacement = fakeStore(replacementState);
  const next = coordinator();
  const retry = next.admit(() => sequence(replacement.store, command));
  assert.deepEqual(await retry.completion, { status: "accepted", revision: 1n });
  assert.equal(replacement.calls.commits, 0);
  assert.equal(replacementState.revision, 1n);
  assert.equal(replacementState.receipts.size, 1);

  const beforeRefusal = { ...fake.calls };
  assert.deepEqual(instance.admit(() => sequence(fake.store, command)), { admitted: false });
  assert.deepEqual(fake.calls, beforeRefusal);
  releaseBarrier.resolve();
  assert.deepEqual(await admitted.completion, { status: "accepted", revision: 1n });
  await next.shutdown();
});
