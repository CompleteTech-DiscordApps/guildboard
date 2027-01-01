import assert from "node:assert/strict";
import { test } from "node:test";
import { createTestClock } from "../support/clock.mjs";
import { createFixtureNetworkUploadProgress } from "../support/fixture-network-upload-progress.mjs";

test("all scripted bytes can be sent before an independently rejected response", async () => {
  const clock = createTestClock();
  const upload = createFixtureNetworkUploadProgress({
    clock,
    payloadBytes: 9,
    increments: [2, 3, 4],
    incrementDelayMs: 10,
    responseDelayMs: 40,
    rejectResponse: true,
  });
  const rejection = assert.rejects(upload.response, /Scripted upload response rejected/);

  await clock.advanceByAsync(30);
  assert.deepEqual(upload.events, [
    { type: "progress", loaded: 2, total: 9 },
    { type: "progress", loaded: 5, total: 9 },
    { type: "progress", loaded: 9, total: 9 },
  ]);
  assert.deepEqual(upload.observe(), {
    payloadBytes: 9,
    sentBytes: 9,
    progressCount: 3,
    totalVisible: true,
    responseSettlements: 0,
    terminal: undefined,
    pendingTimers: 1,
  });

  await clock.advanceByAsync(10);
  await rejection;
  assert.equal(upload.events.at(-1).outcome, "rejected");
  assert.equal(upload.observe().terminal, "response-rejected");
  assert.equal(upload.observe().pendingTimers, 0);
  assert.equal(clock.pendingCount(), 0);
});

test("zero-byte uploads emit zero progress and unknown totals omit total", async () => {
  const clock = createTestClock();
  const upload = createFixtureNetworkUploadProgress({
    clock,
    payloadBytes: 0,
    increments: [],
    totalVisible: false,
    incrementDelayMs: 5,
    responseDelayMs: 10,
  });
  const response = upload.response;

  await clock.advanceByAsync(5);
  assert.deepEqual(upload.events, [{ type: "progress", loaded: 0 }]);
  assert.equal(Object.hasOwn(upload.events[0], "total"), false);
  await clock.advanceByAsync(5);
  assert.deepEqual(await response, { status: 200 });
  assert.equal(upload.observe().sentBytes, 0);
  assert.equal(upload.observe().responseSettlements, 1);
  assert.equal(clock.pendingCount(), 0);
});

test("cancellation after the final increment ignores a late callback and clears timers", async () => {
  const clock = createTestClock();
  const upload = createFixtureNetworkUploadProgress({
    clock,
    payloadBytes: 8,
    increments: [3, 5],
    incrementDelayMs: 10,
    responseDelayMs: 100,
  });
  const rejection = assert.rejects(upload.response, /Scripted upload cancelled/);

  await clock.advanceByAsync(20);
  assert.equal(upload.observe().sentBytes, 8);
  assert.equal(upload.cancel(), true);
  assert.equal(upload.cancel(), false);
  assert.equal(upload.notifyProgress(8), false);
  await rejection;

  assert.equal(upload.events.length, 3);
  assert.equal(upload.events.at(-1).outcome, "cancelled");
  assert.equal(upload.observe().responseSettlements, 1);
  assert.equal(upload.observe().pendingTimers, 0);
  assert.equal(clock.pendingCount(), 0);
});

test("simultaneous transfers keep independent counters and timer cleanup", async () => {
  const clock = createTestClock();
  const first = createFixtureNetworkUploadProgress({
    clock,
    payloadBytes: 6,
    increments: [2, 4],
    incrementDelayMs: 10,
    responseDelayMs: 50,
  });
  const second = createFixtureNetworkUploadProgress({
    clock,
    payloadBytes: 5,
    increments: [1, 4],
    incrementDelayMs: 15,
    responseDelayMs: 30,
  });
  const firstRejection = assert.rejects(first.response, /Scripted upload cancelled/);
  const secondResponse = second.response;

  await clock.advanceByAsync(15);
  assert.equal(first.observe().sentBytes, 2);
  assert.equal(second.observe().sentBytes, 1);
  assert.equal(first.cancel(), true);
  await firstRejection;
  await clock.advanceByAsync(15);
  assert.deepEqual(await secondResponse, { status: 200 });

  assert.equal(first.observe().sentBytes, 2);
  assert.equal(first.observe().pendingTimers, 0);
  assert.equal(second.observe().sentBytes, 5);
  assert.equal(second.observe().pendingTimers, 0);
  assert.equal(clock.pendingCount(), 0);
});

test("malformed byte scripts are refused before scheduling timers", () => {
  const clock = createTestClock();
  assert.throws(
    () => createFixtureNetworkUploadProgress({ clock, payloadBytes: 4, increments: [2, 1] }),
    /must sum to payloadBytes/,
  );
  assert.equal(clock.pendingCount(), 0);
});
