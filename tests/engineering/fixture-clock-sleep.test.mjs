import assert from "node:assert/strict";
import { test } from "node:test";
import { createTestClock } from "../support/clock.mjs";
import { createFixtureClockSleepScope } from "../support/fixture-clock-sleep.mjs";

function trackListeners(signal) {
  const originalAdd = signal.addEventListener.bind(signal);
  const originalRemove = signal.removeEventListener.bind(signal);
  const listeners = new Set();
  signal.addEventListener = (type, listener, options) => {
    if (type === "abort") listeners.add(listener);
    return originalAdd(type, listener, options);
  };
  signal.removeEventListener = (type, listener, options) => {
    if (type === "abort") listeners.delete(listener);
    return originalRemove(type, listener, options);
  };
  return listeners;
}

function assertAbort(error) {
  assert.equal(error?.name, "AbortError");
  return true;
}

test("abort before registration rejects without listeners or timers", async () => {
  const clock = createTestClock();
  const scope = createFixtureClockSleepScope(clock);
  const controller = new AbortController();
  controller.abort();

  await assert.rejects(scope.sleep(5, { signal: controller.signal }), assertAbort);
  assert.equal(scope.pendingCount(), 0);
  assert.equal(clock.pendingCount(), 0);
  scope.dispose();
});

test("same-deadline sleeps resolve in registration order exactly once", async () => {
  const clock = createTestClock();
  const scope = createFixtureClockSleepScope(clock);
  const seen = [];
  const first = scope.sleep(10).then(() => seen.push("first"));
  const second = scope.sleep(10).then(() => seen.push("second"));

  assert.equal(scope.pendingCount(), 2);
  assert.equal(await clock.advanceByAsync(10), 2);
  await Promise.all([first, second]);
  assert.deepEqual(seen, ["first", "second"]);
  assert.equal(scope.pendingCount(), 0);
  assert.equal(clock.pendingCount(), 0);
  scope.dispose();
});

test("nested delays schedule and finish during one asynchronous advance", async () => {
  const clock = createTestClock();
  const scope = createFixtureClockSleepScope(clock);
  const seen = [];
  const done = scope.sleep(4).then(async () => {
    seen.push("first");
    await scope.sleep(6);
    seen.push("second");
  });

  assert.equal(await clock.advanceByAsync(10), 2);
  await done;
  assert.deepEqual(seen, ["first", "second"]);
  assert.equal(scope.pendingCount(), 0);
  assert.equal(clock.pendingCount(), 0);
  scope.dispose();
});

test("abort cancels only its timer and removes its listener", async () => {
  const clock = createTestClock();
  const scope = createFixtureClockSleepScope(clock);
  const controller = new AbortController();
  const listeners = trackListeners(controller.signal);
  let settlements = 0;
  const sleeping = scope.sleep(20, { signal: controller.signal }).then(
    () => {
      settlements += 1;
    },
    (error) => {
      settlements += 1;
      assertAbort(error);
    },
  );

  assert.equal(listeners.size, 1);
  controller.abort();
  await sleeping;
  assert.equal(settlements, 1);
  assert.equal(listeners.size, 0);
  assert.equal(scope.pendingCount(), 0);
  assert.equal(clock.pendingCount(), 0);
  scope.dispose();
});

test("disposal is repeatable and cancels only this scope on a shared clock", async () => {
  const clock = createTestClock();
  const firstScope = createFixtureClockSleepScope(clock);
  const secondScope = createFixtureClockSleepScope(clock);
  const firstController = new AbortController();
  const secondController = new AbortController();
  const firstListeners = trackListeners(firstController.signal);
  const secondListeners = trackListeners(secondController.signal);
  let firstSettlements = 0;
  const first = firstScope.sleep(5, { signal: firstController.signal }).then(
    () => {
      firstSettlements += 1;
    },
    (error) => {
      firstSettlements += 1;
      assertAbort(error);
    },
  );
  const second = secondScope.sleep(8, { signal: secondController.signal });

  firstScope.dispose();
  firstScope.dispose();
  await first;
  assert.equal(firstSettlements, 1);
  assert.equal(firstListeners.size, 0);
  assert.equal(clock.pendingCount(), 1);
  assert.equal(secondScope.pendingCount(), 1);
  assert.equal(secondListeners.size, 1);

  await clock.advanceByAsync(8);
  await second;
  assert.equal(secondListeners.size, 0);
  assert.equal(secondScope.pendingCount(), 0);
  assert.equal(clock.pendingCount(), 0);
  secondScope.dispose();
});

test("timer capacity failure rolls back listener and pending registration", async () => {
  const clock = createTestClock({ maxTimers: 1 });
  const unrelated = clock.setTimeout(() => {}, 100);
  const scope = createFixtureClockSleepScope(clock);
  const controller = new AbortController();
  const listeners = trackListeners(controller.signal);

  await assert.rejects(scope.sleep(10, { signal: controller.signal }), /Timer capacity exceeded/);
  assert.equal(listeners.size, 0);
  assert.equal(scope.pendingCount(), 0);
  assert.equal(clock.pendingCount(), 1);
  clock.clearTimeout(unrelated);
  assert.equal(clock.pendingCount(), 0);
  scope.dispose();
});

test("scope rejects work over its pending bound and remains usable after completion", async () => {
  const clock = createTestClock();
  const scope = createFixtureClockSleepScope(clock, { maxPending: 1 });
  const first = scope.sleep(4);

  await assert.rejects(scope.sleep(4), /Pending sleep capacity exceeded/);
  assert.equal(scope.pendingCount(), 1);
  await clock.advanceByAsync(4);
  await first;
  assert.equal(scope.pendingCount(), 0);
  const next = scope.sleep(1);
  await clock.advanceByAsync(1);
  await next;
  assert.equal(clock.pendingCount(), 0);
  scope.dispose();
});
