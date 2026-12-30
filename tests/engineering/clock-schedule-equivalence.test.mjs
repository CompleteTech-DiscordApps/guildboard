import assert from "node:assert/strict";
import { test } from "node:test";
import { createTestClock } from "../support/clock.mjs";

async function executeSchedule(asynchronous, chunks) {
  const clock = createTestClock({ initialTime: 0 });
  const events = [];
  const record = (name) => {
    events.push({ name, time: clock.nowMs(), pending: clock.pendingCount() });
  };

  clock.setTimeout(() => {
    record("first");
    clock.setTimeout(() => record("scheduled-at-existing-deadline"), 10);
  }, 10);
  clock.setTimeout(() => record("already-at-deadline"), 20);

  let interval;
  interval = clock.setInterval(() => {
    record("interval");
    if (clock.nowMs() === 20) {
      clock.setTimeout(() => record("sibling-after-self-cancel"), 0);
      clock.clearInterval(interval);
    }
  }, 10);

  const cancelled = clock.setTimeout(() => record("cancelled"), 30);
  clock.clearTimeout(cancelled);
  const initialPending = clock.pendingCount();
  const checkpoints = [];
  let elapsed = 0;
  for (const amount of chunks) {
    const fired = asynchronous
      ? await clock.advanceByAsync(amount)
      : clock.advanceBy(amount);
    elapsed += amount;
    checkpoints.push({
      elapsed,
      fired,
      pending: clock.pendingCount(),
      nextDue: clock.nextDueMs(),
    });
  }

  return {
    events,
    checkpoints,
    final: {
      time: clock.nowMs(),
      pending: clock.pendingCount(),
      nextDue: clock.nextDueMs(),
    },
    initialPending,
  };
}

test("sync and async clock drivers preserve bounded callback scheduling semantics", async () => {
  const chunked = [20, 20, 20];
  const direct = [60];

  const syncChunked = await executeSchedule(false, chunked);
  const asyncChunked = await executeSchedule(true, chunked);
  const syncDirect = await executeSchedule(false, direct);
  const asyncDirect = await executeSchedule(true, direct);

  const result = ({ events, final, initialPending }) => ({ events, final, initialPending });
  assert.deepEqual(result(syncChunked), result(asyncChunked));
  assert.deepEqual(result(syncDirect), result(asyncDirect));
  assert.deepEqual(result(syncChunked), result(syncDirect));
  assert.deepEqual(result(asyncChunked), result(asyncDirect));
  assert.equal(syncChunked.initialPending, 3);
  assert.deepEqual(
    syncDirect.events.map(({ name, time }) => [name, time]),
    [
      ["first", 10],
      ["interval", 10],
      ["already-at-deadline", 20],
      ["scheduled-at-existing-deadline", 20],
      ["interval", 20],
      ["sibling-after-self-cancel", 20],
    ],
  );
  assert.deepEqual(syncChunked.checkpoints, [
    { elapsed: 20, fired: 6, pending: 0, nextDue: undefined },
    { elapsed: 40, fired: 0, pending: 0, nextDue: undefined },
    { elapsed: 60, fired: 0, pending: 0, nextDue: undefined },
  ]);
  assert.deepEqual(syncDirect.checkpoints, [
    { elapsed: 60, fired: 6, pending: 0, nextDue: undefined },
  ]);
  assert.ok(syncDirect.events.every(({ name }) => name !== "cancelled"));
});

test("microtask-scheduled work requires the async clock driver", async () => {
  function scheduleMicrotaskWork(clock, events) {
    clock.setTimeout(() => {
      events.push(["callback", clock.nowMs()]);
      Promise.resolve().then(() => {
        events.push(["microtask", clock.nowMs()]);
        clock.setTimeout(() => events.push(["microtask-work", clock.nowMs()]), 5);
      });
    }, 10);
  }

  const syncClock = createTestClock({ initialTime: 0 });
  const syncEvents = [];
  scheduleMicrotaskWork(syncClock, syncEvents);
  assert.equal(syncClock.advanceBy(20), 1);
  assert.equal(syncClock.pendingCount(), 0);
  await Promise.resolve();
  assert.deepEqual(syncEvents, [
    ["callback", 10],
    ["microtask", 20],
  ]);
  assert.equal(syncClock.pendingCount(), 1);
  assert.equal(syncClock.advanceBy(5), 1);
  assert.deepEqual(syncEvents.at(-1), ["microtask-work", 25]);

  const asyncClock = createTestClock({ initialTime: 0 });
  const asyncEvents = [];
  scheduleMicrotaskWork(asyncClock, asyncEvents);
  assert.equal(await asyncClock.advanceByAsync(20), 2);
  assert.deepEqual(asyncEvents, [
    ["callback", 10],
    ["microtask", 10],
    ["microtask-work", 15],
  ]);
  assert.equal(asyncClock.pendingCount(), 0);
});
