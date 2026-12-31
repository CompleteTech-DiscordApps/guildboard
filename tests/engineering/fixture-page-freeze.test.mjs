import assert from "node:assert/strict";
import { test } from "node:test";
import { ActivityReconnect } from "../../apps/activity/src/reconnect.ts";
import { createTestClock } from "../support/clock.mjs";
import { createPageFreeze } from "../support/fixture-page-freeze.mjs";

function client(clock) {
  const page = createPageFreeze(clock);
  const attempts = [];
  const sdk = {
    reconnect(signal) {
      const attempt = Promise.withResolvers();
      attempts.push({ signal, confirm: attempt.resolve });
      return attempt.promise;
    },
  };
  return { page, attempts, activity: new ActivityReconnect(sdk, page, 10) };
}

test("resume preserves deadline order, FIFO ties and live cancellation at the current time", () => {
  const clock = createTestClock({ initialTime: 100, initialMonotonicMs: 40 });
  const page = createPageFreeze(clock);
  const trace = [];
  const record = (name) => trace.push([name, clock.nowMs(), clock.monotonicMs()]);

  page.setTimeout(() => record("later"), 8);
  page.setTimeout(() => {
    record("first");
    page.clearTimeout(cancelled);
    page.setTimeout(() => record("new"), 0);
  }, 5);
  const cancelled = page.setTimeout(() => assert.fail("cancelled while overdue"), 5);
  page.suspend();
  clock.advanceBy(2);
  page.setTimeout(() => record("tie"), 3);
  page.setTimeout(() => record("future"), 10);
  clock.advanceBy(8);
  assert.deepEqual(trace, []);
  assert.equal(page.pendingCount(), 5);
  assert.equal(clock.nextDueMs(), 112);

  page.resume();
  page.resume();
  assert.deepEqual(trace, [
    ["first", 110, 50],
    ["tie", 110, 50],
    ["later", 110, 50],
  ]);
  assert.equal(page.pendingCount(), 2);
  clock.advanceBy(2);
  assert.deepEqual(trace.slice(3), [
    ["new", 110, 50],
    ["future", 112, 52],
  ]);
  assert.equal(page.pendingCount(), 0);
  assert.equal(clock.pendingCount(), 0);
});

test("suspension after confirmation cannot resurrect a cleared deadline", async () => {
  const clock = createTestClock();
  const { page, attempts, activity } = client(clock);
  const pending = activity.reconnect();
  page.setTimeout(attempts[0].confirm, 4);
  await clock.advanceByAsync(4);
  await pending;
  assert.equal(activity.state, "connected");
  assert.equal(page.pendingCount(), 0);
  page.suspend();
  clock.advanceBy(20);
  page.resume();
  assert.equal(activity.state, "connected");
  assert.equal(attempts[0].signal.aborted, false);
  assert.equal(clock.pendingCount(), 0);
});

test("only the suspended page defers expiry while its peer reconnects", async () => {
  const clock = createTestClock({ initialTime: 0 });
  const frozen = client(clock);
  const peer = client(clock);
  const pending = frozen.activity.reconnect();
  const other = peer.activity.reconnect();
  frozen.page.suspend();
  const confirmation = peer.page.setTimeout(peer.attempts[0].confirm, 6);
  frozen.page.clearTimeout(confirmation);
  await clock.advanceByAsync(15);
  await other;
  assert.equal(peer.activity.state, "connected");
  assert.equal(frozen.activity.state, "reconnecting");
  assert.equal(frozen.attempts[0].signal.aborted, false);
  assert.equal(frozen.page.pendingCount(), 1);
  assert.equal(clock.pendingCount(), 0);

  frozen.page.resume();
  await pending;
  assert.equal(clock.nowMs(), 15);
  assert.equal(frozen.attempts[0].signal.aborted, true);
  assert.equal(frozen.page.pendingCount(), 0);
  frozen.attempts[0].confirm();
  await clock.advanceByAsync(0);
  assert.equal(frozen.activity.state, "timed_out");
  assert.equal(peer.activity.state, "connected");
});

test("supersession before resume cancels the overdue attempt and keeps the new deadline", async () => {
  const clock = createTestClock({ initialTime: 0 });
  const { page, attempts, activity } = client(clock);
  const first = activity.reconnect();
  page.suspend();
  clock.advanceBy(12);
  const second = activity.reconnect();
  await first;
  assert.equal(attempts[0].signal.aborted, true);
  assert.equal(page.pendingCount(), 1);
  attempts[0].confirm();
  page.resume();
  await clock.advanceByAsync(9);
  assert.equal(clock.nextDueMs(), 22);
  assert.equal(activity.state, "reconnecting");
  assert.equal(attempts[1].signal.aborted, false);
  attempts[1].confirm();
  await second;
  assert.equal(activity.state, "connected");
  assert.equal(page.pendingCount(), 0);
  assert.equal(clock.pendingCount(), 0);
});

test("offline disposes an overdue attempt before the page resumes", async () => {
  const clock = createTestClock();
  const { page, attempts, activity } = client(clock);
  const pending = activity.reconnect();
  page.suspend();
  clock.advanceBy(10);
  activity.offline();
  await pending;
  assert.equal(attempts[0].signal.aborted, true);
  assert.equal(page.pendingCount(), 0);
  page.resume();
  attempts[0].confirm();
  await clock.advanceByAsync(1);
  assert.equal(activity.state, "offline");
  assert.equal(clock.pendingCount(), 0);
});

test("discard permanently drops this page's overdue and future timers", () => {
  const clock = createTestClock();
  const page = createPageFreeze(clock);
  const other = createPageFreeze(clock);
  const trace = [];
  page.suspend();
  page.setTimeout(() => assert.fail("overdue"), 1);
  page.setTimeout(() => assert.fail("future"), 3);
  other.setTimeout(() => trace.push("peer"), 3);
  clock.advanceBy(2);
  page.discard();
  page.discard();
  page.resume();
  page.suspend();
  assert.equal(page.state, "discarded");
  assert.equal(page.pendingCount(), 0);
  assert.throws(() => page.setTimeout(() => {}, 0), /discarded/);
  assert.equal(clock.pendingCount(), 1);
  clock.runAll();
  assert.deepEqual(trace, ["peer"]);
});

test("a callback can suspend again or discard the remaining batch", () => {
  const clock = createTestClock();
  const page = createPageFreeze(clock);
  page.suspend();
  page.setTimeout(page.suspend, 1);
  page.setTimeout(page.discard, 1);
  page.setTimeout(() => assert.fail("discarded"), 1);
  clock.advanceBy(2);
  page.resume();
  assert.equal(page.state, "suspended");
  assert.equal(page.pendingCount(), 2);
  page.resume();
  assert.equal(page.state, "discarded");
  assert.equal(page.pendingCount(), 0);
});

test("a throwing callback is consumed once and the remaining batch can resume", () => {
  const clock = createTestClock();
  const page = createPageFreeze(clock);
  const trace = [];
  page.suspend();
  page.setTimeout(() => {
    throw new Error("fixture interruption");
  }, 1);
  page.setTimeout(() => trace.push("remaining"), 2);
  clock.advanceBy(5);
  assert.throws(page.resume, /fixture interruption/);
  assert.equal(page.state, "suspended");
  assert.equal(page.pendingCount(), 1);
  page.resume();
  assert.deepEqual(trace, ["remaining"]);
  assert.equal(page.state, "active");
});

test("invalid timers and clock capacity failure leave no extra page work", () => {
  const clock = createTestClock({ maxTimers: 1 });
  const page = createPageFreeze(clock);
  page.suspend();
  assert.throws(() => page.setTimeout(null, 0), TypeError);
  assert.throws(() => page.setTimeout(() => {}, -1), RangeError);
  assert.equal(page.pendingCount(), 0);
  const handle = page.setTimeout(() => assert.fail("cleared"), 1);
  assert.throws(() => page.setTimeout(() => {}, 1), RangeError);
  assert.equal(page.pendingCount(), 1);
  page.clearTimeout(handle);
  assert.equal(page.pendingCount(), 0);
  assert.equal(clock.pendingCount(), 0);
});

test("overdue timers remain bounded after the shared clock releases its slots", () => {
  const clock = createTestClock({ maxTimers: 1 });
  const page = createPageFreeze(clock);
  page.suspend();
  for (let i = 0; i < 4096; i++) {
    page.setTimeout(() => assert.fail("discarded"), 0);
    clock.advanceBy(0);
  }
  assert.throws(() => page.setTimeout(() => {}, 0), /Page timer capacity/);
  assert.equal(page.pendingCount(), 4096);
  assert.equal(clock.pendingCount(), 0);
  page.discard();
  assert.equal(page.pendingCount(), 0);
});
