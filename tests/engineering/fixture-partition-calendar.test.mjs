import assert from "node:assert/strict";
import { test } from "node:test";
import { createPartitionCalendar } from "../support/fixture-partition-calendar.mjs";

test("directed outages normalize overlapping and touching windows", () => {
  const calendar = createPartitionCalendar([
    { from: "a", to: "b", startMs: 10, endMs: 20 },
    { from: "a", to: "b", startMs: 18, endMs: 30 },
    { from: "a", to: "b", startMs: 30, endMs: 40 },
  ]);

  assert.equal(calendar.canSend("a", "b", 9), true);
  assert.equal(calendar.canSend("a", "b", 10), false);
  assert.equal(calendar.canSend("a", "b", 39), false);
  assert.equal(calendar.canSend("a", "b", 40), true);
  assert.equal(calendar.canSend("b", "a", 10), true);
  assert.equal(calendar.nextChangeAfter(0), 10);
  assert.equal(calendar.nextChangeAfter(10), 40);
  assert.equal(calendar.nextChangeAfter(40), undefined);
});

test("simultaneous healing and isolation preserve reverse direction and third peer", () => {
  const calendar = createPartitionCalendar([
    { from: "a", to: "b", startMs: 5, endMs: 15 },
    { from: "b", to: "a", startMs: 15, endMs: 25 },
    { from: "a", to: "b", startMs: 15, endMs: 20 },
  ]);

  assert.equal(calendar.canSend("a", "b", 14), false);
  assert.equal(calendar.canSend("b", "a", 14), true);
  assert.equal(calendar.canSend("a", "b", 15), false);
  assert.equal(calendar.canSend("b", "a", 15), false);
  assert.equal(calendar.canSend("a", "b", 20), true);
  assert.equal(calendar.canSend("b", "a", 20), false);
  assert.equal(calendar.canSend("a", "c", 15), true);
  assert.equal(calendar.canSend("c", "a", 15), true);
  assert.equal(calendar.nextChangeAfter(14), 15);
  assert.equal(calendar.nextChangeAfter(15), 20);
  assert.equal(calendar.nextChangeAfter(20), 25);
});

test("repeated queries are stable and outage windows are half open", () => {
  const calendar = createPartitionCalendar([
    { from: "sender", to: "receiver", startMs: 100, endMs: 200 },
  ]);
  const expected = [true, false, false, true];
  for (let repeat = 0; repeat < 3; repeat++) {
    assert.deepEqual(
      [99, 100, 199, 200].map((time) => calendar.canSend("sender", "receiver", time)),
      expected,
    );
    assert.equal(calendar.nextChangeAfter(99), 100);
    assert.equal(calendar.nextChangeAfter(100), 200);
  }
  assert.equal(calendar.canSend("sender", "sender", 150), true);
});

test("rejects invalid intervals and out of-range queries", () => {
  for (const intervals of [
    null,
    {},
    [{ from: "a", to: "b", startMs: 1, endMs: 1 }],
    [{ from: "a", to: "b", startMs: 2, endMs: 1 }],
    [{ from: "a", to: "a", startMs: 1, endMs: 2 }],
    [{ from: "", to: "b", startMs: 1, endMs: 2 }],
    [{ from: "a", to: "b", startMs: -1, endMs: 2 }],
    [{ from: "a", to: "b", startMs: 1.5, endMs: 2 }],
    [{ from: "a", to: "b", startMs: 1, endMs: 2, extra: true }],
  ]) {
    assert.throws(() => createPartitionCalendar(intervals));
  }
  const calendar = createPartitionCalendar([]);
  assert.throws(() => calendar.canSend("a", "b", -1), RangeError);
  assert.throws(() => calendar.canSend("a", "b", Number.NaN), RangeError);
  assert.throws(() => calendar.canSend(" ", "b", 0), TypeError);
  assert.throws(() => calendar.nextChangeAfter(Number.POSITIVE_INFINITY), RangeError);
});

test("randomized small schedules match direct interval membership", () => {
  let state = 0x51f15e;
  const random = (limit) => {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
    return state % limit;
  };
  const peers = ["a", "b", "c"];
  for (let sample = 0; sample < 80; sample++) {
    const raw = [];
    for (let count = random(14); count > 0; count--) {
      const from = peers[random(peers.length)];
      let to = peers[random(peers.length)];
      if (to === from) to = peers[(peers.indexOf(to) + 1) % peers.length];
      const startMs = random(30);
      raw.push({ from, to, startMs, endMs: startMs + 1 + random(10) });
    }
    const calendar = createPartitionCalendar(raw);
    for (const from of peers) {
      for (const to of peers) {
        for (let atMs = 0; atMs < 45; atMs++) {
          const directlyReachable =
            from === to ||
            !raw.some(
              (interval) =>
                interval.from === from &&
                interval.to === to &&
                interval.startMs <= atMs &&
                atMs < interval.endMs,
            );
          assert.equal(calendar.canSend(from, to, atMs), directlyReachable);
        }
      }
    }
  }
});
