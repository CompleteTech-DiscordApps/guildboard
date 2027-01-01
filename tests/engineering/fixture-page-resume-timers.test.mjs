import assert from "node:assert/strict";
import { test } from "node:test";
import { createTestClock } from "../support/clock.mjs";
import { createPageResumeTimers } from "../support/fixture-page-resume-timers.mjs";

test("staggered page freezes preserve due time and report late delivery separately", () => {
  const clock = createTestClock({ initialTime: 100 });
  const { pageA, pageB, observer } = createPageResumeTimers(clock);
  const deliveries = [];
  const record = (owner) => (timing) =>
    deliveries.push([owner, timing.dueTime, timing.deliveredAt]);

  pageA.setTimeout(record("A"), 5);
  pageB.setTimeout(record("B"), 8);
  observer.setTimeout(record("observer"), 7);
  pageA.suspend();
  clock.advanceBy(2);
  pageB.suspend();
  clock.advanceBy(10);

  assert.deepEqual(deliveries, [["observer", 107, 107]]);
  pageA.resume();
  assert.deepEqual(deliveries, [
    ["observer", 107, 107],
    ["A", 105, 112],
  ]);
  pageA.resume();
  pageB.resume();
  assert.deepEqual(deliveries, [
    ["observer", 107, 107],
    ["A", 105, 112],
    ["B", 108, 112],
  ]);
});

test("disposing one frozen page does not affect the other page or observer", () => {
  const clock = createTestClock({ initialTime: 0 });
  const harness = createPageResumeTimers(clock);
  const deliveries = [];
  harness.pageA.suspend();
  harness.pageA.setTimeout(() => assert.fail("disposed page callback ran"), 1);
  harness.pageB.setTimeout(
    ({ dueTime, deliveredAt }) => deliveries.push(["B", dueTime, deliveredAt]),
    2,
  );
  harness.observer.setTimeout(
    ({ dueTime, deliveredAt }) => deliveries.push(["O", dueTime, deliveredAt]),
    3,
  );

  clock.advanceBy(1);
  harness.pageA.dispose();
  clock.advanceBy(2);
  harness.pageA.resume();

  assert.deepEqual(deliveries, [
    ["B", 2, 2],
    ["O", 3, 3],
  ]);
  assert.equal(harness.pageA.pendingCount(), 0);
  assert.equal(harness.pageB.pendingCount(), 0);
  assert.equal(harness.observer.pendingCount(), 0);
});

test("cancellation while frozen removes overdue work without touching peer timers", () => {
  const clock = createTestClock({ initialTime: 0 });
  const { pageA, pageB } = createPageResumeTimers(clock);
  const deliveries = [];
  pageA.suspend();
  const cancelled = pageA.setTimeout(() => assert.fail("cancelled callback ran"), 2);
  pageB.setTimeout(() => deliveries.push("B"), 4);
  clock.advanceBy(3);
  pageA.clearTimeout(cancelled);
  pageA.resume();

  assert.deepEqual(deliveries, []);
  assert.equal(pageA.pendingCount(), 0);
  assert.equal(clock.pendingCount(), 1);
  clock.advanceBy(1);
  assert.deepEqual(deliveries, ["B"]);
});

test("equal deadlines retain clock order and callbacks may schedule later work", () => {
  const clock = createTestClock({ initialTime: 20 });
  const { pageA, pageB, observer } = createPageResumeTimers(clock);
  const trace = [];

  pageA.setTimeout(() => {
    trace.push("A:first");
    pageA.setTimeout(({ dueTime, deliveredAt }) => trace.push(["A:next", dueTime, deliveredAt]), 0);
  }, 4);
  pageA.setTimeout(() => trace.push("A:second"), 4);
  pageB.setTimeout(() => trace.push("B:first"), 4);
  observer.setTimeout(() => trace.push("observer:first"), 4);
  pageA.suspend();
  clock.advanceBy(4);

  assert.deepEqual(trace, ["B:first", "observer:first"]);
  pageA.resume();
  assert.deepEqual(trace, ["B:first", "observer:first", "A:first", "A:second"]);
  clock.advanceBy(0);
  assert.deepEqual(trace, ["B:first", "observer:first", "A:first", "A:second", ["A:next", 24, 24]]);
});

test("teardown clears only timers owned by the harness", () => {
  const clock = createTestClock({ initialTime: 0 });
  const harness = createPageResumeTimers(clock);
  const external = clock.setTimeout(() => {}, 10);
  harness.pageA.setTimeout(() => {}, 11);
  harness.pageB.setTimeout(() => {}, 12);
  harness.observer.setTimeout(() => {}, 13);
  harness.pageA.suspend();
  harness.teardown();
  harness.teardown();

  assert.equal(clock.pendingCount(), 1);
  assert.equal(harness.pageA.pendingCount(), 0);
  assert.equal(harness.pageB.pendingCount(), 0);
  assert.equal(harness.observer.pendingCount(), 0);
  assert.equal(harness.pageA.state, "disposed");
  assert.equal(harness.observer.state, "disposed");
  assert.throws(() => harness.pageB.setTimeout(() => {}, 0), /disposed/);
  clock.clearTimeout(external);
});
