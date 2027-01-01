import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import { test } from "node:test";
import { createGracefulShutdownCoordinator } from "../../apps/api/src/graceful-shutdown.ts";

function fixture(overrides = {}) {
  return {
    drainMs: 10,
    reconnectMs: 10,
    flushMs: 10,
    closeSocketsWithReconnectGuidance: () => {},
    flushTelemetry: () => {},
    ...overrides,
  };
}

function wakeEarly(t, setNow, now) {
  setNow(now);
  t.mock.timers.tick(10);
}

test("drain reschedules early wakeups through a fractional remainder", async (t) => {
  let now = 100.25;
  t.mock.method(performance, "now", () => now);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const operation = Promise.withResolvers();
  const calls = [];
  const coordinator = createGracefulShutdownCoordinator(
    fixture({
      closeSocketsWithReconnectGuidance() {
        calls.push("reconnect");
      },
      flushTelemetry() {
        calls.push("flush");
      },
    }),
  );
  const admitted = coordinator.admit(() => operation.promise);
  const shutdown = coordinator.shutdown();

  wakeEarly(t, (value) => (now = value), 101);
  wakeEarly(t, (value) => (now = value), 103.5);
  wakeEarly(t, (value) => (now = value), 107.25);
  wakeEarly(t, (value) => (now = value), 109.5);
  assert.deepEqual(calls, []);
  now = 110.25;
  t.mock.timers.tick(10);
  assert.deepEqual(await shutdown, {
    drain: { outcome: "deadline-elapsed", pendingOperations: 1, failedOperations: 0 },
    reconnect: "completed",
    telemetry: "completed",
  });
  assert.equal(coordinator.shutdown(), shutdown);
  operation.resolve("late original result");
  assert.equal(await admitted.completion, "late original result");
  assert.deepEqual(calls, ["reconnect", "flush"]);
});

test("reconnect and flush reschedule early wakeups, then clear the latest timer on settlement", async (t) => {
  for (const phase of ["reconnect", "flush"]) {
    await t.test(phase, async (t) => {
      let now = 200.25;
      t.mock.method(performance, "now", () => now);
      t.mock.timers.enable({ apis: ["setTimeout"] });
      const clearTimeout = t.mock.method(globalThis, "clearTimeout");
      const pending = Promise.withResolvers();
      const started = Promise.withResolvers();
      let signal;
      const calls = [];
      const options = {
        closeSocketsWithReconnectGuidance(currentSignal) {
          calls.push("reconnect");
          if (phase === "reconnect") {
            signal = currentSignal;
            started.resolve();
            return pending.promise;
          }
        },
        flushTelemetry(currentSignal) {
          calls.push("flush");
          if (phase === "flush") {
            signal = currentSignal;
            started.resolve();
            return pending.promise;
          }
        },
      };
      const coordinator = createGracefulShutdownCoordinator(fixture(options));
      const shutdown = coordinator.shutdown();
      await started.promise;

      wakeEarly(t, (value) => (now = value), 201);
      wakeEarly(t, (value) => (now = value), 203.5);
      wakeEarly(t, (value) => (now = value), 207.25);
      wakeEarly(t, (value) => (now = value), 209.5);
      assert.equal(signal.aborted, false);
      const clearsBeforeSettlement = clearTimeout.mock.callCount();
      pending.resolve();
      const result = await shutdown;
      assert.equal(
        clearTimeout.mock.callCount(),
        clearsBeforeSettlement + (phase === "reconnect" ? 2 : 1),
      );
      assert.equal(coordinator.shutdown(), shutdown);
      assert.equal(await coordinator.shutdown(), result);

      now = 210.25;
      t.mock.timers.tick(100);
      assert.equal(signal.aborted, false);
      assert.deepEqual(calls, ["reconnect", "flush"]);
      assert.equal(result[phase === "reconnect" ? "reconnect" : "telemetry"], "completed");
    });
  }
});

test("a cleanup cutoff aborts once and starts the next phase with its full budget", async (t) => {
  let now = 300.25;
  t.mock.method(performance, "now", () => now);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const reconnect = Promise.withResolvers();
  const telemetry = Promise.withResolvers();
  const started = Promise.withResolvers();
  const flushStarted = Promise.withResolvers();
  const calls = [];
  let reconnectSignal;
  let telemetrySignal;
  let aborts = 0;
  let telemetryAborts = 0;
  const coordinator = createGracefulShutdownCoordinator(
    fixture({
      closeSocketsWithReconnectGuidance(signal) {
        calls.push("reconnect");
        reconnectSignal = signal;
        signal.addEventListener("abort", () => aborts++);
        started.resolve();
        return reconnect.promise;
      },
      flushTelemetry(signal) {
        calls.push("flush");
        telemetrySignal = signal;
        signal.addEventListener("abort", () => telemetryAborts++);
        flushStarted.resolve();
        return telemetry.promise;
      },
    }),
  );
  const shutdown = coordinator.shutdown();
  await started.promise;

  wakeEarly(t, (value) => (now = value), 301);
  wakeEarly(t, (value) => (now = value), 303.5);
  wakeEarly(t, (value) => (now = value), 307.25);
  wakeEarly(t, (value) => (now = value), 309.5);
  assert.equal(reconnectSignal.aborted, false);
  now = 310.25;
  t.mock.timers.tick(10);
  assert.equal(reconnectSignal.aborted, true);
  assert.equal(aborts, 1);
  await flushStarted.promise;
  assert.equal(calls.join(","), "reconnect,flush");
  assert.equal(telemetrySignal.aborted, false);

  const resultPromise = shutdown;
  now = 310.25;
  t.mock.timers.tick(9);
  assert.equal(telemetrySignal.aborted, false);
  now = 320.25;
  t.mock.timers.tick(10);
  assert.deepEqual(await resultPromise, {
    drain: { outcome: "settled", pendingOperations: 0, failedOperations: 0 },
    reconnect: "deadline-elapsed",
    telemetry: "deadline-elapsed",
  });
  assert.equal(aborts, 1);
  assert.equal(telemetryAborts, 1);
  assert.equal(coordinator.shutdown(), shutdown);
  reconnect.reject(new Error("late reconnect"));
  telemetry.reject(new Error("late telemetry"));
});
