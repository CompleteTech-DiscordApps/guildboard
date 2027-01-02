import assert from "node:assert/strict";
import test from "node:test";
import { createTestClock } from "../support/clock.mjs";
import { createIdleDeadlineQueue } from "../support/fixture-idle-deadlines.mjs";

function fixture() {
  const clock = createTestClock();
  const queue = createIdleDeadlineQueue(clock);
  return { clock, queue };
}

test("equal deadlines dispatch in submission order, and expired work runs at zero budget", () => {
  const { clock, queue } = fixture();
  const seen = [];
  queue.requestIdleCallback((deadline) => seen.push(["first", deadline.didTimeout]));
  queue.requestIdleCallback((deadline) => seen.push(["second", deadline.didTimeout]));
  queue.requestIdleCallback((deadline) => seen.push(["timed-1", deadline.didTimeout]), {
    timeout: 5,
  });
  queue.requestIdleCallback((deadline) => seen.push(["timed-2", deadline.didTimeout]), {
    timeout: 5,
  });

  clock.advanceBy(5);
  const result = queue.runTurn({ budgetMs: 0 });

  assert.deepEqual(seen, [
    ["timed-1", true],
    ["timed-2", true],
  ]);
  assert.equal(result.callbacksRun, 2);
  assert.equal(result.remainingTimeMs, 0);
  assert.equal(result.pendingCount, 2);
});

test("cancel during dispatch suppresses the next task and newly submitted work waits for another turn", () => {
  const { queue } = fixture();
  const seen = [];
  let cancelled;
  queue.requestIdleCallback(() => {
    seen.push("first");
    assert.equal(queue.cancelIdleCallback(cancelled), true);
    queue.requestIdleCallback(() => seen.push("later"));
  });
  cancelled = queue.requestIdleCallback(() => seen.push("cancelled"));

  const firstTurn = queue.runTurn({ budgetMs: 10 });
  assert.deepEqual(seen, ["first"]);
  assert.equal(firstTurn.pendingCount, 1);
  queue.runTurn({ budgetMs: 10 });
  assert.deepEqual(seen, ["first", "later"]);
});

test("busy periods expire timeouts without making remaining time negative", () => {
  const { clock, queue } = fixture();
  let didTimeout;
  queue.requestIdleCallback(
    (deadline) => {
      didTimeout = deadline.didTimeout;
      assert.equal(deadline.timeRemaining(), 0);
      deadline.consume(100);
    },
    { timeout: 10 },
  );

  clock.advanceBy(60_000);
  const result = queue.runTurn({ budgetMs: 0 });
  assert.equal(didTimeout, true);
  assert.equal(result.remainingTimeMs, 0);
  assert.equal(result.pendingCount, 0);
});

test("timeout-triggered callbacks report zero remaining time with a positive turn budget", () => {
  const { clock, queue } = fixture();
  let observed;
  queue.requestIdleCallback(
    (deadline) => {
      observed = {
        didTimeout: deadline.didTimeout,
        timeRemaining: deadline.timeRemaining(),
      };
    },
    { timeout: 1 },
  );

  clock.advanceBy(2);
  const result = queue.runTurn({ budgetMs: 10 });

  assert.deepEqual(observed, { didTimeout: true, timeRemaining: 0 });
  assert.equal(result.remainingTimeMs, 10);
  assert.equal(result.callbacksRun, 1);
});

test("explicit budget consumption bounds callbacks per turn and leaves work queued", () => {
  const { queue } = fixture();
  const seen = [];
  for (let index = 0; index < 5; index += 1) {
    queue.requestIdleCallback((deadline) => {
      seen.push(deadline.timeRemaining());
      deadline.consume(2);
    });
  }

  const result = queue.runTurn({ budgetMs: 5, maxCallbacks: 2 });
  assert.deepEqual(seen, [5, 3]);
  assert.equal(result.callbacksRun, 2);
  assert.equal(result.remainingTimeMs, 1);
  assert.equal(result.pendingCount, 3);
});

test("callback exceptions are reported and do not strand later work", () => {
  const { queue } = fixture();
  const seen = [];
  const failure = new Error("synthetic callback failure");
  queue.requestIdleCallback(() => {
    throw failure;
  });
  queue.requestIdleCallback(() => seen.push("after failure"));

  const result = queue.runTurn({ budgetMs: 1 });
  assert.deepEqual(result.errors, [failure]);
  assert.deepEqual(seen, ["after failure"]);
  assert.equal(result.pendingCount, 0);
});

test("clear cleans a partially drained queue and stale handles", () => {
  const { queue } = fixture();
  const seen = [];
  const first = queue.requestIdleCallback(() => seen.push("ran"));
  const second = queue.requestIdleCallback(() => seen.push("cleared"));
  const third = queue.requestIdleCallback(() => seen.push("cleared"));

  queue.runTurn({ budgetMs: 1, maxCallbacks: 1 });
  assert.equal(queue.cancelIdleCallback(first), false);
  assert.equal(queue.clear(), 2);
  assert.equal(queue.clear(), 0);
  assert.equal(queue.cancelIdleCallback(second), false);
  assert.equal(queue.cancelIdleCallback(third), false);
  assert.deepEqual(seen, ["ran"]);
  assert.equal(queue.pendingCount(), 0);
});

test("synthetic background rendering consumes only the available frame budget", () => {
  const { queue } = fixture();
  const completed = [];
  let nextChunk = 0;
  const renderChunk = (deadline) => {
    while (nextChunk < 6 && deadline.timeRemaining() >= 2) {
      completed.push(nextChunk++);
      deadline.consume(2);
    }
    if (nextChunk < 6) queue.requestIdleCallback(renderChunk);
  };
  queue.requestIdleCallback(renderChunk);

  const first = queue.runTurn({ budgetMs: 5 });
  assert.deepEqual(completed, [0, 1]);
  assert.equal(first.remainingTimeMs, 1);
  assert.equal(first.pendingCount, 1);
  queue.runTurn({ budgetMs: 8 });
  assert.deepEqual(completed, [0, 1, 2, 3, 4, 5]);
  assert.equal(queue.pendingCount(), 0);
});

test("invalid budgets, timeouts, and capacity fail without queue side effects", () => {
  const queue = createIdleDeadlineQueue(createTestClock(), { maxPending: 1 });
  const handle = queue.requestIdleCallback(() => {});
  assert.throws(() => queue.requestIdleCallback(() => {}), /capacity/);
  assert.throws(() => queue.requestIdleCallback(() => {}, { timeout: -1 }), /timeout/);
  assert.throws(() => queue.runTurn({ budgetMs: -1 }), /budget/);
  assert.equal(queue.pendingCount(), 1);
  assert.equal(queue.cancelIdleCallback(handle), true);
  assert.equal(queue.pendingCount(), 0);
});
