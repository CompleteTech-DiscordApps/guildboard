import assert from "node:assert/strict";
import test from "node:test";
import { createWebLockManager } from "../support/fixture-web-locks.mjs";

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

const tick = () => new Promise((resolve) => setImmediate(resolve));

test("shared readers run together, while a queued writer keeps FIFO ahead of a later reader", async () => {
  const manager = createWebLockManager();
  const firstGate = deferred();
  const secondGate = deferred();
  const writerGate = deferred();
  const entered = [];
  const first = manager.request("board", { mode: "shared" }, async () => {
    entered.push("reader-1");
    await firstGate.promise;
  });
  const second = manager.request("board", { mode: "shared" }, async () => {
    entered.push("reader-2");
    await secondGate.promise;
  });
  await tick();
  const writer = manager.request("board", async () => {
    entered.push("writer");
    await writerGate.promise;
  });
  const laterReader = manager.request("board", { mode: "shared" }, () => entered.push("reader-3"));
  assert.deepEqual(entered, ["reader-1", "reader-2"]);
  assert.equal(manager.pendingCount(), 2);

  firstGate.resolve();
  await first;
  await tick();
  assert.deepEqual(entered, ["reader-1", "reader-2"]);
  secondGate.resolve();
  await second;
  await tick();
  assert.deepEqual(entered, ["reader-1", "reader-2", "writer"]);
  writerGate.resolve();
  await writer;
  await laterReader;
  assert.deepEqual(entered, ["reader-1", "reader-2", "writer", "reader-3"]);
  assert.equal(manager.pendingCount(), 0);
  await manager.teardown();
});

test("different names progress independently and manager instances are isolated", async () => {
  const left = createWebLockManager();
  const right = createWebLockManager();
  const gate = deferred();
  let otherRan = false;
  const held = left.request("same", () => gate.promise);
  await tick();
  await right.request("same", () => {
    otherRan = true;
  });
  await left.request("different", () => {
    otherRan = true;
  });
  assert.equal(otherRan, true);
  assert.equal(left.pendingCount(), 0);
  gate.resolve();
  await held;
  await left.teardown();
  await right.teardown();
});

test("ifAvailable reports immediate unavailability without queueing", async () => {
  const manager = createWebLockManager({ maxPending: 1 });
  const gate = deferred();
  const held = manager.request("x", () => gate.promise);
  await tick();
  let calledWith;
  await manager.request("x", { ifAvailable: true }, (lock) => {
    calledWith = lock;
  });
  assert.equal(calledWith, null);
  assert.equal(manager.pendingCount(), 0);
  gate.resolve();
  await held;
  await manager.teardown();
});

test("queued cancellation removes only that request and the next waiter proceeds", async () => {
  const manager = createWebLockManager();
  const gate = deferred();
  const controller = new AbortController();
  const entered = [];
  const held = manager.request("x", () => gate.promise);
  await tick();
  const cancelled = manager.request("x", { signal: controller.signal }, () =>
    entered.push("cancelled"),
  );
  const next = manager.request("x", () => entered.push("next"));
  assert.equal(manager.pendingCount("x"), 2);
  controller.abort();
  await assert.rejects(cancelled, { name: "AbortError" });
  assert.equal(manager.pendingCount("x"), 1);
  gate.resolve();
  await Promise.all([held, next]);
  assert.deepEqual(entered, ["next"]);
  assert.equal(manager.pendingCount(), 0);
  await manager.teardown();
});

test("cancellation after admission does not cancel the running callback", async () => {
  const manager = createWebLockManager();
  const gate = deferred();
  const controller = new AbortController();
  let entered = 0;
  const running = manager.request("x", { signal: controller.signal }, async () => {
    entered++;
    await gate.promise;
    return "done";
  });
  await tick();
  controller.abort();
  gate.resolve();
  assert.equal(await running, "done");
  assert.equal(entered, 1);
  await manager.teardown();
});

test("reentrant requests reuse the callback ownership and release after nested completion", async () => {
  const manager = createWebLockManager();
  const gate = deferred();
  const order = [];
  const outer = manager.request("x", async () => {
    order.push("outer-start");
    const inner = await manager.request("x", async () => {
      order.push("inner-start");
      await gate.promise;
      order.push("inner-end");
      return 42;
    });
    assert.equal(inner, 42);
    order.push("outer-end");
  });
  await tick();
  assert.deepEqual(order, ["outer-start", "inner-start"]);
  assert.equal(manager.pendingCount(), 0);
  gate.resolve();
  await outer;
  assert.deepEqual(order, ["outer-start", "inner-start", "inner-end", "outer-end"]);
  await manager.teardown();
});

test("async work scheduled by a settled callback queues behind the current holder", async () => {
  const manager = createWebLockManager();
  const currentGate = deferred();
  const timerRequested = deferred();
  const order = [];
  let timerRequest;
  await manager.request("x", () => {
    setTimeout(() => {
      order.push("timer-request");
      timerRequest = manager.request("x", () => order.push("timer-critical-section"));
      timerRequested.resolve();
    }, 0);
  });
  const current = manager.request("x", async () => {
    order.push("current-enter");
    await currentGate.promise;
    order.push("current-leave");
  });
  await timerRequested.promise;
  await tick();
  assert.deepEqual(order, ["current-enter", "timer-request"]);
  assert.equal(manager.pendingCount("x"), 1);

  currentGate.resolve();
  await Promise.all([current, timerRequest]);
  assert.deepEqual(order, [
    "current-enter",
    "timer-request",
    "current-leave",
    "timer-critical-section",
  ]);
  await manager.teardown();
});

test("a shared owner cannot reenter as exclusive", async () => {
  const manager = createWebLockManager();
  await assert.rejects(
    manager.request("x", { mode: "shared" }, () => manager.request("x", async () => "unreachable")),
    { name: "TypeError" },
  );
  await manager.teardown();
});

test("callback rejection releases ownership so a queued request can run", async () => {
  const manager = createWebLockManager();
  const gate = deferred();
  const failure = new Error("callback failed");
  let nextRan = false;
  const first = manager.request("x", async () => {
    await gate.promise;
    throw failure;
  });
  await tick();
  const next = manager.request("x", () => {
    nextRan = true;
  });
  gate.resolve();
  await assert.rejects(first, (error) => error === failure);
  await next;
  assert.equal(nextRan, true);
  await manager.teardown();
});

test("teardown rejects queued work, starts no new callbacks, and rejects later requests", async () => {
  const manager = createWebLockManager({ maxPending: 2 });
  const gate = deferred();
  const entered = [];
  const held = manager.request("x", () => gate.promise);
  await tick();
  const queuedA = manager.request("x", () => entered.push("a"));
  const queuedB = manager.request("x", () => entered.push("b"));
  await manager.teardown();
  await assert.rejects(queuedA, { name: "AbortError" });
  await assert.rejects(queuedB, { name: "AbortError" });
  await assert.rejects(
    manager.request("x", () => entered.push("late")),
    { name: "AbortError" },
  );
  assert.deepEqual(entered, []);
  assert.equal(manager.pendingCount(), 0);
  gate.resolve();
  await held;
  assert.deepEqual(entered, []);
});

test("queue capacity is bounded and refused enqueue has no callback side effect", async () => {
  const manager = createWebLockManager({ maxPending: 1 });
  const gate = deferred();
  const held = manager.request("x", () => gate.promise);
  await tick();
  let queuedRan = false;
  const queued = manager.request("x", () => {
    queuedRan = true;
  });
  let refusedRan = false;
  await assert.rejects(
    manager.request("x", () => {
      refusedRan = true;
    }),
    { name: "QuotaExceededError" },
  );
  assert.equal(refusedRan, false);
  assert.equal(manager.pendingCount(), 1);
  gate.resolve();
  await Promise.all([held, queued]);
  assert.equal(queuedRan, true);
  await manager.teardown();
});

test("reentrant context does not cross manager instances", async () => {
  const left = createWebLockManager();
  const right = createWebLockManager();
  const rightGate = deferred();
  const leftGate = deferred();
  const entered = [];
  const rightHeld = right.request("x", async () => {
    entered.push("right-held");
    await rightGate.promise;
  });
  await tick();
  const leftHeld = left.request("x", async () => {
    entered.push("left-held");
    const pendingRight = right.request("x", () => entered.push("right-reentrant-attempt"));
    await leftGate.promise;
    rightGate.resolve();
    await pendingRight;
  });
  await tick();
  assert.deepEqual(entered, ["right-held", "left-held"]);
  leftGate.resolve();
  await Promise.all([leftHeld, rightHeld]);
  assert.deepEqual(entered, ["right-held", "left-held", "right-reentrant-attempt"]);
  await left.teardown();
  await right.teardown();
});

test("a synchronous callback throw rejects its request and releases the lock", async () => {
  const manager = createWebLockManager();
  const thrown = new Error("synchronous failure");
  let nextRan = false;
  await assert.rejects(
    manager.request("x", () => {
      throw thrown;
    }),
    (error) => error === thrown,
  );
  await manager.request("x", () => {
    nextRan = true;
  });
  assert.equal(nextRan, true);
  await manager.teardown();
});

test("an already-aborted signal refuses the request before queueing or invoking", async () => {
  const manager = createWebLockManager();
  const controller = new AbortController();
  controller.abort();
  let called = false;
  await assert.rejects(
    manager.request("x", { signal: controller.signal }, () => {
      called = true;
    }),
    { name: "AbortError" },
  );
  assert.equal(called, false);
  assert.equal(manager.pendingCount(), 0);
  await manager.teardown();
});
