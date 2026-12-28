import assert from "node:assert/strict";
import { test } from "node:test";
import { createTestClock, MAX_EPOCH_MS } from "../support/clock.mjs";

const initialMonotonicMs = 17;

function snapshot(clock) {
  return {
    time: clock.nowMs(),
    elapsed: clock.monotonicMs() - initialMonotonicMs,
    nextDue: clock.nextDueMs(),
    pending: clock.pendingCount(),
  };
}

for (const scenario of [
  { name: "lands exactly on the limit", start: MAX_EPOCH_MS - 4, final: MAX_EPOCH_MS },
  { name: "would overshoot the limit", start: MAX_EPOCH_MS - 3, final: MAX_EPOCH_MS - 1 },
]) {
  for (const asynchronous of [false, true]) {
    const method = asynchronous ? "runAllAsync" : "runAll";
    test(`${method}: interval ${scenario.name} and retires after its final tick`, async () => {
      const clock = createTestClock({
        initialTime: scenario.start,
        initialMonotonicMs,
        maxSteps: 4,
      });
      const events = [];
      const record = (name) => events.push({ name, ...snapshot(clock) });
      clock.setTimeout(() => record("timeout"), scenario.final - scenario.start);
      clock.setInterval(() => record("interval"), 2);

      const before = snapshot(clock);
      if (asynchronous) {
        await assert.rejects(clock.advanceByAsync(MAX_EPOCH_MS - scenario.start + 1), RangeError);
      } else {
        assert.throws(() => clock.advanceBy(MAX_EPOCH_MS - scenario.start + 1), RangeError);
      }
      assert.deepEqual(snapshot(clock), before);
      assert.deepEqual(events, []);

      assert.equal(await clock[method](), scenario.name === "lands exactly on the limit" ? 3 : 2);
      const first = scenario.start + 2;
      const expected = [];
      if (first < scenario.final) {
        expected.push({
          name: "interval",
          time: first,
          elapsed: 2,
          nextDue: scenario.final,
          pending: 2,
        });
      }
      expected.push(
        {
          name: "timeout",
          time: scenario.final,
          elapsed: scenario.final - scenario.start,
          nextDue: scenario.final,
          pending: 1,
        },
        {
          name: "interval",
          time: scenario.final,
          elapsed: scenario.final - scenario.start,
          nextDue: undefined,
          pending: 0,
        },
      );
      assert.deepEqual(events, expected);
      assert.deepEqual(snapshot(clock), {
        time: scenario.final,
        elapsed: scenario.final - scenario.start,
        nextDue: undefined,
        pending: 0,
      });
      assert.equal(await clock[method](), 0);
    });

    test(`${method}: throwing final interval ${scenario.name} leaves queued work usable`, async () => {
      const clock = createTestClock({
        initialTime: scenario.start,
        initialMonotonicMs,
        maxSteps: 4,
      });
      const events = [];
      const record = (name) => events.push({ name, ...snapshot(clock) });
      const failure = new Error("final tick");
      clock.setTimeout(() => record("timeout"), scenario.final - scenario.start);
      clock.setInterval(() => {
        if (clock.nowMs() === scenario.final) {
          clock.setTimeout(() => record("survivor"), 0);
          record("interval");
          throw failure;
        }
        record("interval");
      }, 2);

      if (asynchronous) {
        await assert.rejects(clock[method](), (error) => error === failure);
      } else {
        assert.throws(
          () => clock[method](),
          (error) => error === failure,
        );
      }
      assert.deepEqual(snapshot(clock), {
        time: scenario.final,
        elapsed: scenario.final - scenario.start,
        nextDue: scenario.final,
        pending: 1,
      });
      assert.deepEqual(events.at(-1), { name: "interval", ...snapshot(clock) });
      assert.equal(await clock[method](), 1);
      assert.deepEqual(events.at(-1), {
        name: "survivor",
        time: scenario.final,
        elapsed: scenario.final - scenario.start,
        nextDue: undefined,
        pending: 0,
      });
      assert.deepEqual(
        events.map((event) => event.name),
        scenario.final === MAX_EPOCH_MS
          ? ["interval", "timeout", "interval", "survivor"]
          : ["timeout", "interval", "survivor"],
      );
    });
  }
}
