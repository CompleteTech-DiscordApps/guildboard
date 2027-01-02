import assert from "node:assert/strict";
import test from "node:test";
import { createTestClock } from "../support/clock.mjs";
import { createFixtureWorkerRequestHarness } from "../support/fixture-worker-request-correlation.mjs";

test("correlates concurrent requests when independently delayed replies arrive out of order", async () => {
  const clock = createTestClock();
  const harness = createFixtureWorkerRequestHarness({ clock, timeoutMs: 100 });
  harness.setHandler(({ payload, reply }) => reply(`reply:${payload}`, payload === "first" ? 20 : 5));
  const first = harness.request("first");
  const second = harness.request("second");
  assert.equal(harness.deliverRequest(), true);
  assert.equal(harness.deliverRequest(), true);
  assert.deepEqual(harness.snapshot().requestIds, [1, 2]);
  await clock.advanceByAsync(5);
  assert.equal(await second, "reply:second");
  assert.equal(harness.snapshot().outstandingCount, 1);
  await clock.advanceByAsync(15);
  assert.equal(await first, "reply:first");
  assert.equal(clock.pendingCount(), 0);
  harness.dispose();
});

test("bounds outstanding work and the identifiers exposed by snapshots", async () => {
  const harness = createFixtureWorkerRequestHarness({ clock: createTestClock(), maxOutstanding: 3, snapshotLimit: 2 });
  const requests = [harness.request(1), harness.request(2), harness.request(3)];
  await assert.rejects(harness.request(4), /limit reached/u);
  assert.deepEqual(harness.snapshot(), { incarnation: 0, outstandingCount: 3, capacity: 3, requestIds: [1, 2] });
  harness.dispose();
  await Promise.all(requests.map((request) => assert.rejects(request, /disposed/u)));
});

test("times out requests and ignores duplicate and unknown reply identifiers", async () => {
  const clock = createTestClock();
  const harness = createFixtureWorkerRequestHarness({ clock, timeoutMs: 10 });
  const request = harness.request("pending");
  const timedOut = assert.rejects(request, /timed out/u);
  assert.equal(harness.deliverReply({ incarnation: 0, requestId: 999, ok: true, value: "unknown" }), true);
  await clock.advanceByAsync(10);
  await timedOut;
  assert.equal(harness.snapshot().outstandingCount, 0);
  assert.equal(clock.pendingCount(), 0);
  harness.dispose();
});

test("a duplicate reply cannot settle a later request with a different identifier", async () => {
  const harness = createFixtureWorkerRequestHarness({ clock: createTestClock() });
  let original;
  harness.setHandler((request) => {
    original = request;
    request.reply("first reply");
    request.reply("duplicate reply");
  });
  const first = harness.request("first");
  harness.deliverRequest();
  assert.equal(await first, "first reply");

  let current;
  harness.setHandler((request) => { current = request; });
  const next = harness.request("next");
  harness.deliverRequest();
  harness.deliverReply({ incarnation: original.incarnation, requestId: original.requestId, ok: true, value: "late duplicate" });
  assert.equal(harness.snapshot().outstandingCount, 1);
  assert.equal(current.requestId, original.requestId + 1);
  current.reply("current reply");
  assert.equal(await next, "current reply");
  harness.dispose();
});

test("worker replacement fences a late reply from settling a new incarnation request", async () => {
  const clock = createTestClock();
  const harness = createFixtureWorkerRequestHarness({ clock, timeoutMs: 50 });
  let oldRequest;
  harness.setHandler((request) => { oldRequest = request; });
  const old = harness.request("old");
  assert.equal(harness.deliverRequest(), true);
  const oldRejected = assert.rejects(old, /replaced/u);
  const nextIncarnation = harness.replaceWorker(({ payload, reply }) => reply(payload));
  const current = harness.request("new");
  assert.equal(harness.deliverRequest(), true);
  assert.equal(oldRequest.reply("late"), undefined);
  assert.equal(await current, "new");
  await oldRejected;
  assert.equal(nextIncarnation, 1);
  assert.equal(clock.pendingCount(), 0);
  harness.dispose();
});

test("handler throws reject once and clear timers; disposal during dispatch is safe", async () => {
  const clock = createTestClock();
  const harness = createFixtureWorkerRequestHarness({ clock, timeoutMs: 100 });
  harness.setHandler(() => { throw new Error("handler failed"); });
  const failed = harness.request("throw");
  assert.equal(harness.deliverRequest(), true);
  await assert.rejects(failed, /handler failed/u);
  assert.equal(clock.pendingCount(), 0);

  harness.setHandler(({ reply }) => { harness.dispose(); reply("too late"); });
  const disposed = harness.request("dispose while dispatching");
  assert.equal(harness.deliverRequest(), true);
  await assert.rejects(disposed, /disposed/u);
  assert.equal(harness.deliverRequest(), false);
  assert.equal(clock.pendingCount(), 0);
});

test("rejects a request when the channel queue is full without retaining its timeout", async () => {
  const clock = createTestClock();
  const harness = createFixtureWorkerRequestHarness({ clock, maxOutstanding: 2, maxQueueSize: 1, timeoutMs: 25 });
  const first = harness.request("fills receiver queue");
  const second = harness.request("refused");
  await assert.rejects(second, /queue is full/u);
  assert.equal(harness.snapshot().outstandingCount, 1);
  harness.dispose();
  await assert.rejects(first, /disposed/u);
  assert.equal(clock.pendingCount(), 0);
});
