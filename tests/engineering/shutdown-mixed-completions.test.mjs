import assert from "node:assert/strict";
import { test } from "node:test";
import { createGracefulShutdownCoordinator } from "../../apps/api/src/graceful-shutdown.ts";

const budgets = { drainMs: 60_000, reconnectMs: 60_000, flushMs: 60_000 };

for (const order of [
  ["successA", "failureB", "successB", "failureA"],
  ["failureA", "successB", "failureB", "successA"],
]) {
  test(`mixed completions drain independently: ${order.join(", ")}`, async () => {
    const calls = [];
    const attempts = [];
    const hookPromises = [];
    const reconnectStarted = Promise.withResolvers();
    const releaseReconnect = Promise.withResolvers();
    let forbiddenRuns = 0;
    let coordinator;
    const hook = (name) => {
      calls.push(name);
      attempts.push(coordinator.admit(() => forbiddenRuns++));
      hookPromises.push(coordinator.shutdown());
    };
    coordinator = createGracefulShutdownCoordinator({
      ...budgets,
      closeSocketsWithReconnectGuidance() {
        hook("reconnect");
        reconnectStarted.resolve();
        return releaseReconnect.promise;
      },
      flushTelemetry() {
        hook("flush");
      },
    });
    const otherCalls = [];
    const other = createGracefulShutdownCoordinator({
      ...budgets,
      closeSocketsWithReconnectGuidance: () => otherCalls.push("reconnect"),
      flushTelemetry: () => otherCalls.push("flush"),
    });

    const prior = Promise.withResolvers();
    const priorError = new Error("before drain");
    const priorAdmission = coordinator.admit(() => prior.promise);
    assert.equal(priorAdmission.admitted, true);
    const priorCompletion = assert.rejects(
      priorAdmission.completion,
      (error) => error === priorError,
    );
    prior.reject(priorError);
    await priorCompletion;

    const operations = {
      successA: { deferred: Promise.withResolvers(), value: { id: "successA" } },
      successB: { deferred: Promise.withResolvers(), value: { id: "successB" } },
      failureA: { deferred: Promise.withResolvers(), error: new Error("failureA") },
      failureB: { deferred: Promise.withResolvers(), error: new Error("failureB") },
    };
    for (const operation of Object.values(operations)) {
      const admission = coordinator.admit(() => operation.deferred.promise);
      assert.equal(admission.admitted, true);
      operation.completion = operation.error
        ? assert.rejects(admission.completion, (error) => error === operation.error)
        : admission.completion.then((value) => assert.equal(value, operation.value));
    }
    const last = Promise.withResolvers();
    const lastValue = { id: "last" };
    const lastAdmission = coordinator.admit(() => last.promise);
    assert.equal(lastAdmission.admitted, true);
    const shutdown = coordinator.shutdown();
    assert.equal(coordinator.isAcceptingWork(), false);
    assert.equal(coordinator.shutdown(), shutdown);
    assert.deepEqual(
      coordinator.admit(() => forbiddenRuns++),
      { admitted: false },
    );

    // The other coordinator remains live while the first is draining.
    assert.equal(other.isAcceptingWork(), true);
    const otherPending = Promise.withResolvers();
    const otherValue = { id: "other" };
    const otherAdmission = other.admit(() => otherPending.promise);
    assert.equal(otherAdmission.admitted, true);
    for (const name of order) {
      const operation = operations[name];
      if (operation.error) operation.deferred.reject(operation.error);
      else operation.deferred.resolve(operation.value);
      await operation.completion;
    }
    assert.deepEqual(calls, []);
    assert.deepEqual(otherCalls, []);
    assert.equal(other.isAcceptingWork(), true);
    const otherExtraValue = { id: "other extra" };
    const otherExtra = other.admit(() => otherExtraValue);
    assert.equal(otherExtra.admitted, true);
    assert.equal(await otherExtra.completion, otherExtraValue);
    const otherShutdown = other.shutdown();
    assert.equal(other.shutdown(), otherShutdown);
    assert.deepEqual(
      other.admit(() => forbiddenRuns++),
      { admitted: false },
    );
    otherPending.resolve(otherValue);
    assert.equal(await otherAdmission.completion, otherValue);
    const otherResult = await otherShutdown;
    assert.deepEqual(otherResult, {
      drain: { outcome: "settled", pendingOperations: 0, failedOperations: 0 },
      reconnect: "completed",
      telemetry: "completed",
    });
    assert.equal(Object.isFrozen(otherResult), true);
    assert.equal(Object.isFrozen(otherResult.drain), true);
    assert.deepEqual(otherCalls, ["reconnect", "flush"]);
    assert.deepEqual(calls, []);

    last.resolve(lastValue);
    assert.equal(await lastAdmission.completion, lastValue);
    await reconnectStarted.promise;
    assert.deepEqual(calls, ["reconnect"]);
    assert.deepEqual(attempts, [{ admitted: false }]);
    assert.deepEqual(hookPromises, [shutdown]);
    releaseReconnect.resolve();
    const result = await shutdown;
    assert.deepEqual(result, {
      drain: { outcome: "settled", pendingOperations: 0, failedOperations: 2 },
      reconnect: "completed",
      telemetry: "completed",
    });
    assert.equal(Object.isFrozen(result), true);
    assert.equal(Object.isFrozen(result.drain), true);
    assert.deepEqual(calls, ["reconnect", "flush"]);
    assert.deepEqual(attempts, [{ admitted: false }, { admitted: false }]);
    assert.deepEqual(hookPromises, [shutdown, shutdown]);
    assert.equal(forbiddenRuns, 0);
    assert.equal(await coordinator.shutdown(), result);
    assert.equal(await other.shutdown(), otherResult);
    assert.deepEqual(calls, ["reconnect", "flush"]);
    assert.deepEqual(otherCalls, ["reconnect", "flush"]);
  });
}
