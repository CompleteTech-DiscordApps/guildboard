import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import { test } from "node:test";
import { createGracefulShutdownCoordinator } from "../../apps/api/src/graceful-shutdown.ts";

const budgets = { drainMs: 60_000, reconnectMs: 60_000, flushMs: 60_000 };

function expectSealed(coordinator, attempts) {
  assert.equal(coordinator.isAcceptingWork(), false);
  assert.deepEqual(coordinator.admit(() => attempts.push("forbidden")), { admitted: false });
}

test("successful hooks reenter shutdown and share one ordered completion", async () => {
  const calls = [];
  const reentrant = [];
  let coordinator;
  coordinator = createGracefulShutdownCoordinator({
    ...budgets,
    closeSocketsWithReconnectGuidance() {
      calls.push("reconnect");
      expectSealed(coordinator, calls);
      reentrant.push(coordinator.shutdown());
    },
    flushTelemetry() {
      calls.push("flush");
      expectSealed(coordinator, calls);
      reentrant.push(coordinator.shutdown());
    },
  });

  const shutdown = coordinator.shutdown();
  assert.equal(coordinator.isAcceptingWork(), false);
  assert.equal(coordinator.shutdown(), shutdown);
  const result = await shutdown;

  assert.deepEqual(result, {
    drain: { outcome: "settled", pendingOperations: 0, failedOperations: 0 },
    reconnect: "completed",
    telemetry: "completed",
  });
  assert.deepEqual(calls, ["reconnect", "flush"]);
  assert.deepEqual(reentrant, [shutdown, shutdown]);
  assert.equal(coordinator.shutdown(), shutdown);
  assert.deepEqual(calls, ["reconnect", "flush"]);
});

test("a throwing reconnect hook reenters without repeating close or flush", async () => {
  const calls = [];
  const reentrant = [];
  let coordinator;
  coordinator = createGracefulShutdownCoordinator({
    ...budgets,
    closeSocketsWithReconnectGuidance() {
      calls.push("reconnect");
      expectSealed(coordinator, calls);
      reentrant.push(coordinator.shutdown());
      throw new Error("synthetic reconnect failure");
    },
    flushTelemetry() {
      calls.push("flush");
      expectSealed(coordinator, calls);
      reentrant.push(coordinator.shutdown());
    },
  });

  const shutdown = coordinator.shutdown();
  const result = await shutdown;

  assert.deepEqual(result, {
    drain: { outcome: "settled", pendingOperations: 0, failedOperations: 0 },
    reconnect: "failed",
    telemetry: "completed",
  });
  assert.deepEqual(calls, ["reconnect", "flush"]);
  assert.deepEqual(reentrant, [shutdown, shutdown]);
  assert.equal(coordinator.shutdown(), shutdown);
  assert.deepEqual(calls, ["reconnect", "flush"]);
});

test("an abort listener reenters at the cleanup cutoff and shares the deadline result", async (t) => {
  let now = 100;
  t.mock.method(performance, "now", () => now);
  t.mock.timers.enable({ apis: ["setTimeout"] });

  const hook = Promise.withResolvers();
  const started = Promise.withResolvers();
  const calls = [];
  const reentrant = [];
  let coordinator;
  coordinator = createGracefulShutdownCoordinator({
    drainMs: 10,
    reconnectMs: 10,
    flushMs: 10,
    closeSocketsWithReconnectGuidance(signal) {
      calls.push("reconnect");
      assert.equal(signal.aborted, false);
      signal.addEventListener(
        "abort",
        () => {
          calls.push("reconnect aborted");
          expectSealed(coordinator, calls);
          reentrant.push(coordinator.shutdown());
        },
        { once: true },
      );
      started.resolve();
      return hook.promise;
    },
    flushTelemetry(signal) {
      calls.push("flush");
      assert.equal(signal.aborted, false);
    },
  });

  const shutdown = coordinator.shutdown();
  await started.promise;
  now = 110;
  hook.resolve();
  const result = await shutdown;

  assert.deepEqual(result, {
    drain: { outcome: "settled", pendingOperations: 0, failedOperations: 0 },
    reconnect: "deadline-elapsed",
    telemetry: "completed",
  });
  assert.deepEqual(calls, ["reconnect", "reconnect aborted", "flush"]);
  assert.deepEqual(reentrant, [shutdown]);
  assert.equal(coordinator.shutdown(), shutdown);
  assert.deepEqual(calls, ["reconnect", "reconnect aborted", "flush"]);
});
