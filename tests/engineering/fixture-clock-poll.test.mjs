import assert from "node:assert/strict";
import { test } from "node:test";
import { createTestClock } from "../support/clock.mjs";
import { pollTestClock } from "../support/fixture-clock-poll.mjs";

const limits = (overrides = {}) => ({ deadlineMs: 100, maxElapsedMs: 100, maxSteps: 20, ...overrides });

test("checks immediately and reports a satisfied predicate with its value", async () => {
  const clock = createTestClock({ initialTime: 0 });
  const result = await pollTestClock(clock, () => "ready", limits());
  assert.deepEqual(result, { status: "satisfied", value: "ready", steps: 0, elapsedMs: 0 });
  assert.equal(clock.nowMs(), 0);
});

test("awaits promise continuations and observes work scheduled by another timer", async () => {
  const clock = createTestClock({ initialTime: 0 });
  const seen = [];
  let ready = false;
  clock.setTimeout(() => {
    seen.push(["first", clock.nowMs()]);
    Promise.resolve().then(() => {
      seen.push(["continuation", clock.nowMs()]);
      clock.setTimeout(() => {
        seen.push(["second", clock.nowMs()]);
        ready = true;
      }, 7);
    });
  }, 5);
  const result = await pollTestClock(clock, () => ready, limits());
  assert.deepEqual(result, { status: "satisfied", value: true, steps: 2, elapsedMs: 12 });
  assert.deepEqual(seen, [["first", 5], ["continuation", 5], ["second", 12]]);
});

test("success on the deadline wins and unrelated future timers stay pending", async () => {
  const clock = createTestClock({ initialTime: 0 });
  let ready = false;
  let futureFired = false;
  clock.setTimeout(() => { ready = true; }, 10);
  clock.setTimeout(() => { futureFired = true; }, 11);
  const result = await pollTestClock(clock, () => ready, limits({ deadlineMs: 10 }));
  assert.deepEqual(result, { status: "satisfied", value: true, steps: 1, elapsedMs: 10 });
  assert.equal(clock.pendingCount(), 1);
  assert.equal(clock.nextDueMs(), 11);
  assert.equal(futureFired, false);
});

test("reports the deadline when the queue is empty and advances only to the bound", async () => {
  const clock = createTestClock({ initialTime: 20 });
  const result = await pollTestClock(clock, () => false, limits({ deadlineMs: 25, maxElapsedMs: 9 }));
  assert.deepEqual(result, { status: "deadline", steps: 0, elapsedMs: 5 });
  assert.equal(clock.nowMs(), 25);
  const elapsedClock = createTestClock({ initialTime: 40 });
  const elapsedResult = await pollTestClock(elapsedClock, () => false, limits({ deadlineMs: 60, maxElapsedMs: 2 }));
  assert.deepEqual(elapsedResult, { status: "deadline", steps: 0, elapsedMs: 2 });
  assert.equal(elapsedClock.nowMs(), 42);
});

test("reports an exhausted step budget without firing the next timer", async () => {
  const clock = createTestClock({ initialTime: 0 });
  let calls = 0;
  clock.setTimeout(() => { calls++; }, 1);
  clock.setTimeout(() => { calls++; }, 2);
  const result = await pollTestClock(clock, () => calls > 1, limits({ maxSteps: 1 }));
  assert.deepEqual(result, { status: "step_budget", steps: 1, elapsedMs: 1 });
  assert.equal(calls, 1);
  assert.equal(clock.nowMs(), 1);
  assert.equal(clock.pendingCount(), 1);
});

test("bounds a zero-delay loop and does not advance virtual time", async () => {
  const clock = createTestClock({ initialTime: 0 });
  const spin = () => clock.setTimeout(spin, 0);
  clock.setTimeout(spin, 0);
  const result = await pollTestClock(clock, () => false, limits({ maxSteps: 4 }));
  assert.deepEqual(result, { status: "step_budget", steps: 4, elapsedMs: 0 });
  assert.equal(clock.nowMs(), 0);
  assert.equal(clock.pendingCount(), 1);
});

test("uses independent clocks without affecting the other queue", async () => {
  const first = createTestClock({ initialTime: 0 });
  const second = createTestClock({ initialTime: 1000 });
  let firstReady = false;
  let secondReady = false;
  first.setTimeout(() => { firstReady = true; }, 3);
  second.setTimeout(() => { secondReady = true; }, 8);
  const firstResult = await pollTestClock(first, () => firstReady, limits({ deadlineMs: 10 }));
  assert.deepEqual(firstResult, { status: "satisfied", value: true, steps: 1, elapsedMs: 3 });
  assert.equal(second.nowMs(), 1000);
  assert.equal(second.pendingCount(), 1);
  const secondResult = await pollTestClock(second, () => secondReady, limits({ deadlineMs: 1010 }));
  assert.deepEqual(secondResult, { status: "satisfied", value: true, steps: 1, elapsedMs: 8 });
});

test("propagates predicate failures and validates limits before advancing", async () => {
  const clock = createTestClock({ initialTime: 0 });
  const failure = new Error("predicate failed");
  await assert.rejects(pollTestClock(clock, () => { throw failure; }, limits()), (error) => error === failure);
  assert.equal(clock.nowMs(), 0);
  for (const invalid of [
    { deadlineMs: -1, maxElapsedMs: 1, maxSteps: 1 },
    { deadlineMs: 1, maxElapsedMs: -1, maxSteps: 1 },
    { deadlineMs: 1, maxElapsedMs: 1.5, maxSteps: 1 },
    { deadlineMs: 1, maxElapsedMs: 1, maxSteps: -1 },
  ]) {
    await assert.rejects(pollTestClock(clock, () => false, invalid), { name: "RangeError" });
  }
  await assert.rejects(
    pollTestClock(clock, () => false, { deadlineMs: 1, maxElapsedMs: 1, maxSteps: 1, extra: true }),
    { name: "TypeError" },
  );
  assert.equal(clock.nowMs(), 0);
});
