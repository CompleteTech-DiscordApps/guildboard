import assert from "node:assert/strict";
import { test } from "node:test";
import { createTestClock } from "../support/clock.mjs";
import { createTestCalendarClock } from "../support/fixture-clock-calendar-jumps.mjs";

const start = Date.UTC(2026, 0, 1);

function make(initialTime = start) {
  const clock = createTestClock({ initialTime });
  return { clock, calendar: createTestCalendarClock(clock) };
}

test("relative reconnect timeout keeps its elapsed deadline across wall corrections", () => {
  const { calendar } = make();
  const trace = [];
  const absoluteExpiry = start + 8;
  calendar.setTimeout(() => trace.push(["absolute-expiry", calendar.nowMs() >= absoluteExpiry]), 8);
  calendar.setTimeout(() => trace.push(["reconnect-timeout", calendar.monotonicMs()]), 10);
  calendar.scheduleAdjustment(4, 60_000);
  calendar.scheduleAdjustment(7, -120_000);

  calendar.advanceBy(9);
  assert.deepEqual(trace, [["absolute-expiry", false]]);
  assert.equal(calendar.monotonicMs(), 9);
  assert.equal(calendar.nowMs(), start - 60_000 + 9);
  calendar.advanceBy(1);
  assert.deepEqual(trace, [["absolute-expiry", false], ["reconnect-timeout", 10]]);
  assert.equal(calendar.monotonicMs(), 10);
});

test("same-instant corrections keep registration order relative to queued events", () => {
  const { calendar } = make();
  const trace = [];
  calendar.setTimeout(() => trace.push(["before", calendar.nowMs()]), 5);
  calendar.scheduleAdjustment(5, 30);
  calendar.setTimeout(() => trace.push(["between", calendar.nowMs()]), 5);
  calendar.scheduleAdjustment(5, -10);
  calendar.setTimeout(() => trace.push(["after", calendar.nowMs()]), 5);

  calendar.advanceBy(5);
  assert.deepEqual(trace, [
    ["before", start + 5],
    ["between", start + 35],
    ["after", start + 25],
  ]);
  assert.equal(calendar.nowMs(), start + 25);
});

test("unavailable authoritative time restores after elapsed time continues", () => {
  const { calendar } = make();
  const trace = [];
  calendar.scheduleAvailability(2, false);
  calendar.scheduleAvailability(8, true);
  calendar.setTimeout(() => trace.push(calendar.monotonicMs()), 10);

  calendar.advanceBy(5);
  assert.equal(calendar.isAvailable(), false);
  assert.throws(() => calendar.nowMs(), /unavailable/i);
  assert.throws(() => calendar.nowDate(), /unavailable/i);
  calendar.advanceBy(5);
  assert.equal(calendar.isAvailable(), true);
  assert.equal(calendar.nowMs(), start + 10);
  assert.deepEqual(trace, [10]);
});

test("unsafe wall arithmetic fails without changing offset or elapsed time", () => {
  const { calendar } = make();
  assert.throws(() => calendar.scheduleAdjustment(1, Number.MAX_SAFE_INTEGER), RangeError);
  assert.equal(calendar.nowMs(), start);
  assert.equal(calendar.monotonicMs(), 0);
  assert.equal(calendar.pendingCount(), 0);
});

test("disposing before a scheduled adjustment prevents its effect", () => {
  const { calendar } = make();
  calendar.scheduleAdjustment(4, 500);
  calendar.dispose();
  calendar.advanceBy(10);
  assert.equal(calendar.nowMs(), start + 10);
  assert.equal(calendar.pendingCount(), 0);
  assert.throws(() => calendar.scheduleAdjustment(0, 1), /disposed/i);
});

test("traces repeat and instances remain independent", () => {
  function trace() {
    const first = make();
    const second = make();
    const events = [];
    first.calendar.scheduleAdjustment(2, 100);
    first.calendar.setTimeout(() => events.push(["first", first.calendar.nowMs()]), 3);
    second.calendar.setTimeout(() => events.push(["second", second.calendar.nowMs()]), 3);
    first.calendar.advanceBy(3);
    second.calendar.advanceBy(3);
    assert.equal(second.calendar.nowMs(), start + 3);
    first.calendar.dispose();
    second.calendar.dispose();
    return events;
  }
  assert.deepEqual(trace(), trace());
  assert.deepEqual(trace(), [["first", start + 103], ["second", start + 3]]);
});
