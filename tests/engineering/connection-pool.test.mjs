import assert from "node:assert/strict";
import test from "node:test";
import { createConnectionPool } from "../support/connection-pool.mjs";
import { createTestClock } from "../support/clock.mjs";

function pool(capacity = 1, maxWaiters = 8) {
  const clock = createTestClock();
  return { clock, value: createConnectionPool({ capacity, clock, maxWaiters }) };
}

function code(error, expected) {
  assert.equal(error.code, expected);
}

test("capacity one queues a waiter and hands off a new checkout generation", async () => {
  const { value } = pool();
  const first = await value.acquire();
  const pending = value.acquire();
  assert.deepEqual(value.counts(), {
    capacity: 1, waiting: 1, idle: 0, checkedOut: 1, retired: 0, closed: false,
  });
  assert.equal(first.release(), true);
  const second = await pending;
  assert.equal(second.handle.id, first.handle.id);
  assert.ok(second.generation > first.generation);
  assert.equal(first.release(), false, "stale generation cannot return the reissued handle");
  assert.equal(value.counts().checkedOut, 1);
  assert.equal(second.release(), true);
  assert.equal(second.release(), false, "duplicate return has no effect");
  assert.equal(value.counts().idle, 1);
});

test("timeout wins when release and acquisition deadline coincide", async () => {
  const { clock, value } = pool();
  const first = await value.acquire();
  let releaseResult;
  clock.setTimeout(() => { releaseResult = first.release(); }, 10);
  const timed = value.acquire({ timeoutMs: 10 });
  const outcome = assert.rejects(timed, (error) => {
    code(error, "TIMEOUT");
    return true;
  });
  await clock.advanceByAsync(10);
  await outcome;
  assert.equal(releaseResult, true);
  assert.deepEqual(value.counts(), {
    capacity: 1, waiting: 0, idle: 1, checkedOut: 0, retired: 0, closed: false,
  });
});

test("aborted waiters are removed and later releases remain usable", async () => {
  const { value } = pool();
  const first = await value.acquire();
  const controller = new AbortController();
  const aborted = value.acquire({ signal: controller.signal });
  controller.abort();
  await assert.rejects(aborted, (error) => error.code === "ABORTED");
  assert.equal(value.counts().waiting, 0);
  assert.equal(first.release(), true);
  assert.equal(value.counts().idle, 1);
});

test("discarding the final handle rejects queued and future acquisitions as exhausted", async () => {
  const { value } = pool();
  const first = await value.acquire();
  const queued = value.acquire({ timeoutMs: 100 });
  const queuedOutcome = assert.rejects(queued, (error) => error.code === "EXHAUSTED");
  assert.equal(first.discard(), true);
  assert.equal(first.release(), false);
  assert.deepEqual(value.counts(), {
    capacity: 1, waiting: 0, idle: 0, checkedOut: 0, retired: 1, closed: false,
  });
  await queuedOutcome;
  await assert.rejects(value.acquire(), (error) => error.code === "EXHAUSTED");
  assert.equal(value.counts().waiting, 0);
});

test("shutdown rejects waiters and retires checked out handles on return", async () => {
  const secondPool = pool();
  const occupied = await secondPool.value.acquire();
  const queued = secondPool.value.acquire();
  assert.equal(secondPool.value.shutdown(), true);
  assert.equal(secondPool.value.shutdown(), false);
  await assert.rejects(queued, (error) => error.code === "SHUTDOWN");
  assert.equal(occupied.release(), true);
  assert.equal(secondPool.value.counts().retired, 1);
  await assert.rejects(secondPool.value.acquire(), (error) => error.code === "SHUTDOWN");
});

test("teardown stays isolated from a control pool and a fresh run can acquire", async () => {
  const clock = createTestClock();
  const run = createConnectionPool({ capacity: 1, clock });
  const control = createConnectionPool({ capacity: 1, clock });
  const runLease = await run.acquire();
  const controlLease = await control.acquire();
  assert.equal(run.shutdown(), true);
  assert.equal(runLease.release(), true);
  assert.equal(control.counts().checkedOut, 1);
  assert.equal(controlLease.release(), true);
  assert.equal(control.counts().idle, 1);

  const freshRun = createConnectionPool({ capacity: 1, clock });
  const freshLease = await freshRun.acquire();
  assert.equal(freshLease.handle.id, 1);
  assert.equal(freshRun.counts().checkedOut, 1);
  freshLease.release();
});

test("waiter bound and invalid deadlines reject without changing pool counts", async () => {
  const { value } = pool(1, 1);
  const held = await value.acquire();
  const queued = value.acquire();
  await assert.rejects(value.acquire(), (error) => error.code === "QUEUE_FULL");
  await assert.rejects(value.acquire({ timeoutMs: -1 }), RangeError);
  assert.equal(value.counts().waiting, 1);
  held.release();
  (await queued).release();
  assert.equal(value.counts().idle, 1);
});

test("clock timer-capacity failure removes the attempted waiter", async () => {
  const clock = createTestClock({ maxTimers: 1 });
  const value = createConnectionPool({ capacity: 1, clock });
  const held = await value.acquire();
  clock.setTimeout(() => {}, 100);
  await assert.rejects(value.acquire({ timeoutMs: 20 }), /Timer capacity exceeded/);
  assert.equal(value.counts().waiting, 0);
  held.release();
  assert.equal(value.counts().idle, 1);
});
