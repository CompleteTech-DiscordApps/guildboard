import assert from "node:assert/strict";
import { test } from "node:test";
import { createTestClock } from "../support/clock.mjs";
import { createHttpResponse } from "../support/http-response.mjs";
import { createSdkRateWindow } from "../support/fixture-sdk-rate-window.mjs";

const makeWindow = (clock, options = {}) =>
  createSdkRateWindow({
    clock,
    limits: {
      primary: { capacity: 1, windowMs: 10 },
      secondary: { capacity: 1, windowMs: 10 },
    },
    ...options,
  });

test("tracks remaining capacity, reset time, and blocked request observations", async () => {
  const clock = createTestClock({ initialTime: 1_000 });
  const window = makeWindow(clock);

  assert.deepEqual(await window.request("primary"), {
    bucket: "primary",
    admittedAtMs: 1_000,
    waitedMs: 0,
  });
  const pending = window.request("primary");
  assert.deepEqual(window.observe("primary"), {
    bucket: "primary",
    remaining: 0,
    resetAtMs: 1_010,
    blockedRequests: 1,
    sharedPauseUntilMs: 0,
  });
  await clock.advanceByAsync(10);
  assert.deepEqual(await pending, {
    bucket: "primary",
    admittedAtMs: 1_010,
    waitedMs: 10,
  });
  assert.equal(window.observe("primary").remaining, 0);
  clock.clearAll();
});

test("concurrent callers at a cutoff serialize against one newly available slot", async () => {
  const clock = createTestClock({ initialTime: 2_000 });
  const window = makeWindow(clock);
  await window.request("primary");
  const first = window.request("primary");
  const second = window.request("primary");

  await clock.advanceByAsync(10);
  assert.deepEqual(await first, {
    bucket: "primary",
    admittedAtMs: 2_010,
    waitedMs: 10,
  });
  assert.equal(window.observe("primary").remaining, 0);
  await clock.advanceByAsync(10);
  assert.deepEqual(await second, {
    bucket: "primary",
    admittedAtMs: 2_020,
    waitedMs: 20,
  });
  assert.equal(window.observe("primary").blockedRequests, 3);
  clock.clearAll();
});

test("a blocked bucket does not consume or delay another bucket", async () => {
  const clock = createTestClock({ initialTime: 3_000 });
  const window = makeWindow(clock);
  await window.request("primary");
  const pending = window.request("primary");

  assert.deepEqual(await window.request("secondary"), {
    bucket: "secondary",
    admittedAtMs: 3_000,
    waitedMs: 0,
  });
  assert.equal(window.observe("secondary").remaining, 0);
  assert.equal(window.observe("primary").blockedRequests, 1);
  await clock.advanceByAsync(10);
  await pending;
  clock.clearAll();
});

test("a scripted shared pause blocks independently of bucket capacity", async () => {
  const clock = createTestClock({ initialTime: 4_000 });
  const window = makeWindow(clock, { sharedPauseUntilMs: 4_005 });
  const pending = window.request("primary");

  assert.equal(window.observe("primary").remaining, 1);
  assert.equal(window.observe("primary").resetAtMs, 4_010);
  assert.equal(window.observe("primary").blockedRequests, 1);
  await clock.advanceByAsync(5);
  assert.deepEqual(await pending, {
    bucket: "primary",
    admittedAtMs: 4_005,
    waitedMs: 5,
  });
  assert.equal(window.observe("primary").remaining, 0);
  clock.clearAll();
});

test("shortening a shared pause reschedules requests already waiting", async () => {
  const clock = createTestClock({ initialTime: 1_000 });
  const window = makeWindow(clock, { sharedPauseUntilMs: 1_100 });
  const pending = window.request("primary");

  await clock.advanceByAsync(5);
  assert.equal(window.setSharedPauseUntil(1_008), 1_008);
  await clock.advanceByAsync(3);
  assert.deepEqual(await pending, {
    bucket: "primary",
    admittedAtMs: 1_008,
    waitedMs: 8,
  });
  assert.equal(window.observe("primary").blockedRequests, 2);
  clock.clearAll();
});

test("clearing a shared pause wakes requests already waiting immediately", async () => {
  const clock = createTestClock({ initialTime: 1_000 });
  const window = makeWindow(clock, { sharedPauseUntilMs: 1_100 });
  const pending = window.request("primary");

  await clock.advanceByAsync(5);
  assert.equal(window.setSharedPauseUntil(0), 0);
  assert.deepEqual(await pending, {
    bucket: "primary",
    admittedAtMs: 1_005,
    waitedMs: 5,
  });
  assert.equal(clock.pendingCount(), 0);
  assert.equal(window.observe("primary").blockedRequests, 1);
  clock.clearAll();
});

test("cancellation before retry clears the timer and leaves capacity untouched", async () => {
  const clock = createTestClock({ initialTime: 5_000 });
  const window = makeWindow(clock);
  await window.request("primary");
  const controller = new AbortController();
  const pending = window.request("primary", { signal: controller.signal });
  controller.abort(new Error("synthetic cancellation"));

  await assert.rejects(pending, /synthetic cancellation/);
  assert.equal(clock.pendingCount(), 0);
  assert.equal(window.observe("primary").remaining, 0);
  assert.equal(window.observe("primary").blockedRequests, 1);
  clock.clearAll();
});

test("an unavailable clock refuses requests without consuming capacity", async () => {
  const clock = createTestClock({ initialTime: 6_000, available: false });
  const window = makeWindow(clock);

  await assert.rejects(window.request("primary"), /Server time unavailable/);
  clock.setAvailable(true);
  assert.equal(window.observe("primary").remaining, 1);
  assert.deepEqual(await window.request("primary"), {
    bucket: "primary",
    admittedAtMs: 6_000,
    waitedMs: 0,
  });
  clock.clearAll();
});

test("uses caller supplied synthetic details for a throttled response example", async () => {
  const throttled = createHttpResponse({
    label: "synthetic-sdk-throttle",
    status: 429,
    headers: { "retry-after": "0.01", "x-fixture-bucket": "primary" },
    chunks: ["scripted throttle"],
  });

  assert.equal(throttled.response.status, 429);
  assert.equal(throttled.response.headers.get("retry-after"), "0.01");
  assert.equal(await throttled.response.text(), "scripted throttle");
  assert.equal(throttled.observe().label, "synthetic-sdk-throttle");
});
