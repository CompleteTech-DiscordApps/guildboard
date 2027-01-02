import assert from "node:assert/strict";
import { test } from "node:test";
import { createTestClock } from "../support/clock.mjs";
import {
  createFixtureDeadline,
  FixtureCancelledError,
  FixtureDeadlineError,
} from "../support/deadline.mjs";

function deadline(clock, duration, signal) {
  return createFixtureDeadline({
    clock,
    deadlineMs: clock.monotonicMs() + duration,
    ...(signal ? { signal } : {}),
  });
}

test("synchronous adapter errors settle and release the simulated timer", async () => {
  const clock = createTestClock();
  const failure = new Error("adapter failed");
  await assert.rejects(deadline(clock, 20).wait(() => { throw failure; }), (error) => error === failure);
  assert.equal(clock.pendingCount(), 0);
});

test("an already expired absolute budget rejects without starting the adapter", async () => {
  const clock = createTestClock();
  let started = false;
  const expired = createFixtureDeadline({ clock, deadlineMs: clock.monotonicMs() });
  await assert.rejects(expired.wait(() => { started = true; }), FixtureDeadlineError);
  assert.equal(started, false);
  assert.equal(clock.pendingCount(), 0);
});

test("cancellation during timer setup prevents adapter start and cleans up", async () => {
  const clock = createTestClock();
  const caller = new AbortController();
  const setupClock = {
    monotonicMs: () => clock.monotonicMs(),
    setTimeout(callback, delay) {
      const handle = clock.setTimeout(callback, delay);
      caller.abort("cancelled during setup");
      return handle;
    },
    clearTimeout: (handle) => clock.clearTimeout(handle),
  };
  let started = false;
  await assert.rejects(
    deadline(setupClock, 20, caller.signal).wait(() => { started = true; }),
    (error) => error instanceof FixtureCancelledError && error.cause === "cancelled during setup",
  );
  assert.equal(started, false);
  assert.equal(clock.pendingCount(), 0);
});

test("caller cancellation is distinct from timeout and aborts the adapter signal", async () => {
  const clock = createTestClock();
  const caller = new AbortController();
  let workerSignal;
  const result = deadline(clock, 20, caller.signal).wait((signal) => {
    workerSignal = signal;
    return new Promise(() => {});
  });
  caller.abort("caller stopped");
  await assert.rejects(
    result,
    (error) => error instanceof FixtureCancelledError && error.cause === "caller stopped",
  );
  assert.equal(workerSignal.aborted, true);
  assert.equal(clock.pendingCount(), 0);
});

test("a never-settling adapter times out and its late rejection is consumed", async () => {
  const clock = createTestClock();
  const late = Promise.withResolvers();
  let workerSignal;
  const result = deadline(clock, 7).wait((signal) => {
    workerSignal = signal;
    return late.promise;
  });
  const timedOut = assert.rejects(result, FixtureDeadlineError);
  await clock.advanceByAsync(7);
  await timedOut;
  assert.equal(workerSignal.aborted, true);
  assert.equal(clock.pendingCount(), 0);
  late.reject(new Error("late worker rejection"));
  await clock.advanceByAsync(0);
  assert.equal(clock.pendingCount(), 0);
});

test("successive and nested waits use the same absolute deadline", async () => {
  const clock = createTestClock();
  const shared = deadline(clock, 10);
  assert.equal(await shared.wait(() => "first"), "first");
  await clock.advanceByAsync(6);
  let nestedSignal;
  const nested = shared.wait(async (outerSignal) => {
    nestedSignal = outerSignal;
    return shared.wait(() => "nested");
  });
  assert.equal(await nested, "nested");
  assert.equal(nestedSignal.aborted, false);
  await clock.advanceByAsync(4);
  await assert.rejects(shared.wait(() => "too late"), FixtureDeadlineError);
  assert.equal(clock.pendingCount(), 0);
});

test("one caller timing out does not affect a concurrent caller", async () => {
  const clock = createTestClock();
  const first = deadline(clock, 5);
  const second = deadline(clock, 12);
  const independent = Promise.withResolvers();
  const stalled = first.wait(() => new Promise(() => {}));
  const timedOut = assert.rejects(stalled, FixtureDeadlineError);
  const completed = second.wait(() => independent.promise);
  await clock.advanceByAsync(5);
  await timedOut;
  assert.equal(clock.pendingCount(), 1);
  independent.resolve("independent");
  assert.equal(await completed, "independent");
  assert.equal(clock.pendingCount(), 0);
});
