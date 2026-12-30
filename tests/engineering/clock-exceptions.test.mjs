import assert from "node:assert/strict";
import { test } from "node:test";
import { createTestClock } from "../support/clock.mjs";

const advanceModes = [
  {
    name: "synchronous",
    advance(clock, delta) {
      return clock.advanceBy(delta);
    },
    rejects(clock, delta, error) {
      assert.throws(() => clock.advanceBy(delta), (actual) => actual === error);
    },
  },
  {
    name: "asynchronous",
    async advance(clock, delta) {
      return clock.advanceByAsync(delta);
    },
    async rejects(clock, delta, error) {
      await assert.rejects(clock.advanceByAsync(delta), (actual) => actual === error);
    },
  },
];

for (const mode of advanceModes) {
  test(`${mode.name} advancement recovers after callback exceptions`, async () => {
    const clock = createTestClock({ initialTime: 1_000 });
    const events = [];
    const record = (name) => events.push({ name, time: clock.nowMs(), pending: clock.pendingCount() });
    const oneShotError = new Error("one-shot failed");
    const intervalError = new Error("interval failed");
    let intervalHandle;

    clock.setTimeout(() => {
      record("one-shot");
      clock.setTimeout(() => record("scheduled-before-throw"), 5);
      throw oneShotError;
    }, 10);
    clock.setTimeout(() => record("same-time-after-one-shot"), 10);
    intervalHandle = clock.setInterval(() => {
      clock.clearInterval(intervalHandle);
      record("interval");
      throw intervalError;
    }, 20);
    clock.setTimeout(() => record("same-time-after-interval"), 20);

    await mode.rejects(clock, 30, oneShotError);
    assert.equal(clock.nowMs(), 1_010);
    assert.equal(clock.pendingCount(), 4);
    assert.deepEqual(events, [{ name: "one-shot", time: 1_010, pending: 3 }]);

    await mode.rejects(clock, 10, intervalError);
    assert.equal(clock.nowMs(), 1_020);
    assert.equal(clock.pendingCount(), 1);
    assert.deepEqual(events, [
      { name: "one-shot", time: 1_010, pending: 3 },
      { name: "same-time-after-one-shot", time: 1_010, pending: 3 },
      { name: "scheduled-before-throw", time: 1_015, pending: 2 },
      { name: "interval", time: 1_020, pending: 1 },
    ]);

    assert.equal(await mode.advance(clock, 10), 1);
    assert.equal(clock.nowMs(), 1_030);
    assert.equal(clock.pendingCount(), 0);
    assert.deepEqual(events.at(-1), {
      name: "same-time-after-interval",
      time: 1_020,
      pending: 0,
    });
    assert.deepEqual(events.map(({ name }) => name), [
      "one-shot",
      "same-time-after-one-shot",
      "scheduled-before-throw",
      "interval",
      "same-time-after-interval",
    ]);
  });

  test(`${mode.name} advancement keeps independent clocks isolated`, async () => {
    const left = createTestClock({ initialTime: 100 });
    const right = createTestClock({ initialTime: 200 });
    const events = [];
    left.setTimeout(() => events.push(["left", left.nowMs(), right.nowMs()]), 5);
    right.setTimeout(() => events.push(["right", left.nowMs(), right.nowMs()]), 5);

    assert.equal(await mode.advance(left, 10), 1);
    assert.equal(left.nowMs(), 110);
    assert.equal(right.nowMs(), 200);
    assert.equal(left.pendingCount(), 0);
    assert.equal(right.pendingCount(), 1);
    assert.deepEqual(events, [["left", 105, 200]]);

    assert.equal(await mode.advance(right, 10), 1);
    assert.equal(left.nowMs(), 110);
    assert.equal(right.nowMs(), 210);
    assert.deepEqual(events, [
      ["left", 105, 200],
      ["right", 110, 205],
    ]);
  });

  test(`${mode.name} advancement can clean up after bounded step exhaustion`, async () => {
    const clock = createTestClock({ initialTime: 0, maxSteps: 2 });
    const ticks = [];
    clock.setInterval(() => ticks.push(clock.nowMs()), 1);

    if (mode.name === "synchronous") {
      assert.throws(() => clock.advanceBy(5), {
        name: "RangeError",
        message: "Timer step limit exceeded",
      });
    } else {
      await assert.rejects(clock.advanceByAsync(5), {
        name: "RangeError",
        message: "Timer step limit exceeded",
      });
    }
    assert.deepEqual(ticks, [1, 2]);
    assert.equal(clock.nowMs(), 2);
    assert.equal(clock.pendingCount(), 1);
    assert.equal(clock.clearAll(), 1);
    assert.equal(clock.pendingCount(), 0);
    assert.equal(await mode.advance(clock, 3), 0);
    assert.equal(clock.nowMs(), 5);
    assert.deepEqual(ticks, [1, 2]);
  });
}
