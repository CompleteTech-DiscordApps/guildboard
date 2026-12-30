import assert from "node:assert/strict";
import { test } from "node:test";
import { createTestClock } from "../support/clock.mjs";
import { createResourceDrain } from "../support/resource-drain.mjs";

test("drains in dependency-safe order and rejects acquisition after cancellation", async () => {
  const clock = createTestClock();
  const drain = createResourceDrain({ clock, budgetMs: 20 });
  const order = [];
  for (const [resourceClass, name, key] of [
    ["temporary-resource", "temp-1", "close"],
    ["connection", "conn-1", "close"],
    ["worker", "worker-1", "stop"],
    ["worker", "worker-2", "stop"],
  ]) {
    assert.equal(
      drain.acquire(resourceClass, {
        [key]: () => order.push(`${key}:${name}`),
        verify: () => {
          order.push(`verify:${name}`);
          return true;
        },
      }),
      true,
    );
  }
  drain.cancel();
  assert.equal(drain.isAccepting(), false);
  assert.equal(drain.acquire("worker", { stop() {}, verify: () => true }), false);
  const result = await drain.drain();
  assert.deepEqual(order, [
    "stop:worker-2", "verify:worker-2", "stop:worker-1", "verify:worker-1",
    "close:conn-1", "verify:conn-1", "close:temp-1", "verify:temp-1",
  ]);
  assert.equal(result.outcome, "drained");
  assert.equal(result.counts.worker.acquired, 2);
  assert.equal(result.counts["temporary-resource"].verified, 1);
  assert.deepEqual(result.quarantine, []);
});

test("supports partial setup and shares one teardown promise across simultaneous requests", async () => {
  const clock = createTestClock();
  const drain = createResourceDrain({ clock, budgetMs: 20 });
  let calls = 0;
  drain.acquire("connection", { close: () => { calls += 1; }, verify: () => true });
  const first = drain.drain();
  const second = drain.drain();
  assert.equal(first, second);
  assert.equal((await first).outcome, "drained");
  assert.equal(calls, 1);
});

test("retains throwing and unverifiable resources in class-only quarantine counts", async () => {
  const clock = createTestClock();
  const drain = createResourceDrain({ clock, budgetMs: 20 });
  drain.acquire("worker", { stop: () => { throw new Error("private detail"); }, verify: () => true });
  drain.acquire("connection", { close() {}, verify: () => { throw new Error("private detail"); } });
  drain.acquire("temporary-resource", { close() {}, verify: () => false });
  const result = await drain.drain();
  assert.equal(result.outcome, "quarantined");
  assert.deepEqual(result.quarantine, [
    { resourceClass: "worker", outcome: "failed" },
    { resourceClass: "connection", outcome: "failed" },
    { resourceClass: "temporary-resource", outcome: "unverified" },
  ]);
  assert.deepEqual(result.counts.connection, { acquired: 1, verified: 0, quarantined: 1 });
  assert.equal(JSON.stringify(result).includes("private detail"), false);
});

test("times out an unresolved close, records late completion, and isolates the next run sentinel", async () => {
  const clock = createTestClock();
  let finishClose;
  let verificationCalls = 0;
  const firstRun = createResourceDrain({ clock, budgetMs: 5 });
  firstRun.acquire("temporary-resource", {
    close: () => new Promise((resolve) => { finishClose = resolve; }),
    verify: () => { verificationCalls += 1; return true; },
  });
  const pending = firstRun.drain();
  await Promise.resolve();
  assert.equal(typeof finishClose, "function");
  await clock.advanceByAsync(5);
  const timedOut = await pending;
  assert.equal(timedOut.outcome, "timed-out");
  assert.deepEqual(timedOut.quarantine, [
    { resourceClass: "temporary-resource", outcome: "timed-out" },
  ]);
  finishClose();
  await Promise.resolve();
  assert.equal(verificationCalls, 0);

  let sentinelAlive = true;
  const secondRun = createResourceDrain({ clock, budgetMs: 5 });
  secondRun.acquire("temporary-resource", {
    close() {},
    verify: () => sentinelAlive,
  });
  const secondResult = await secondRun.drain();
  assert.equal(sentinelAlive, true);
  assert.equal(secondResult.outcome, "drained");
});

test("validates configuration and callback shape before registering resources", () => {
  const clock = createTestClock();
  assert.throws(() => createResourceDrain({ clock, budgetMs: -1 }), /Invalid resource drain configuration/);
  const drain = createResourceDrain({ clock, budgetMs: 5 });
  assert.throws(() => drain.acquire("worker", { close() {}, verify() {} }), /Resource callbacks are required/);
  assert.throws(() => drain.acquire("socket", { close() {}, verify() {} }), /Invalid resource class/);
  assert.equal(drain.isAccepting(), true);
});
