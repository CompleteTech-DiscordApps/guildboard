import assert from "node:assert/strict";
import { test } from "node:test";
import { createTestClock } from "../support/clock.mjs";
import { createFakeSdkReadyGate } from "../support/fixture-sdk-ready-gate.mjs";

test("a startup consumer waits for ready before calling the SDK", async () => {
  const clock = createTestClock();
  const sdk = createFakeSdkReadyGate({ clock });
  const startup = (async () => {
    await sdk.ready();
    sdk.call("loadBoard");
  })();

  assert.deepEqual(sdk.callTrace(), [{ sequence: 1, method: "ready-invoked" }]);
  sdk.resolveReady();
  await startup;
  assert.deepEqual(
    sdk.callTrace().map(({ method }) => method),
    ["ready-invoked", "ready-resolved", "loadBoard"],
  );
  assert.equal(clock.pendingCount(), 0);
});

test("a premature SDK call is visible in order without retaining arguments", () => {
  const sdk = createFakeSdkReadyGate({ clock: createTestClock() });
  sdk.call("loadBoard", "secret-like-argument");
  const readiness = sdk.ready();
  readiness.catch(() => {});

  assert.deepEqual(sdk.callTrace(), [
    { sequence: 1, method: "loadBoard" },
    { sequence: 2, method: "ready-invoked" },
  ]);
  assert.equal(JSON.stringify(sdk.callTrace()).includes("secret-like-argument"), false);
  sdk.cancel();
});

test("two simultaneous waiters share one readiness settlement", async () => {
  const clock = createTestClock();
  const sdk = createFakeSdkReadyGate({ clock });
  const first = sdk.ready().then(() => sdk.call("firstContinuation"));
  const second = sdk.ready().then(() => sdk.call("secondContinuation"));
  sdk.resolveReadyAfter(25);

  assert.equal(clock.pendingCount(), 1);
  await clock.advanceByAsync(24);
  assert.deepEqual(sdk.callTrace().map(({ method }) => method), ["ready-invoked", "ready-invoked"]);
  await clock.advanceByAsync(1);
  await Promise.all([first, second]);
  assert.deepEqual(sdk.callTrace().map(({ method }) => method), [
    "ready-invoked",
    "ready-invoked",
    "ready-resolved",
    "firstContinuation",
    "secondContinuation",
  ]);
  assert.equal(clock.pendingCount(), 0);
});

test("failure before ready rejects waiters and leaves no scheduled work", async () => {
  const clock = createTestClock();
  const sdk = createFakeSdkReadyGate({ clock });
  const waiting = sdk.ready();
  const failure = new Error("synthetic startup failure");
  sdk.rejectReady(failure);

  await assert.rejects(waiting, (error) => error === failure);
  assert.equal(sdk.status(), "rejected");
  assert.equal(clock.pendingCount(), 0);
  assert.throws(() => sdk.resolveReady(), /already settled/);
});

test("failure before ready is invoked remains available to a later waiter", async () => {
  const clock = createTestClock();
  const sdk = createFakeSdkReadyGate({ clock });
  const failure = new Error("synthetic startup failure before invocation");
  sdk.rejectReady(failure);

  await assert.rejects(sdk.ready(), (error) => error === failure);
  assert.equal(sdk.status(), "rejected");
  assert.equal(clock.pendingCount(), 0);
});

test("cancellation before ready is invoked remains available to a later waiter", async () => {
  const clock = createTestClock();
  const sdk = createFakeSdkReadyGate({ clock });
  sdk.cancel();

  await assert.rejects(sdk.ready(), { name: "AbortError" });
  assert.equal(sdk.status(), "cancelled");
  assert.equal(clock.pendingCount(), 0);
});

test("cancelling an unused gate does not create an unhandled rejection", async () => {
  const clock = createTestClock();
  const sdk = createFakeSdkReadyGate({ clock });
  sdk.cancel();

  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(sdk.status(), "cancelled");
  assert.equal(clock.pendingCount(), 0);
});

test("cancellation clears a delayed settlement and rejects the waiter", async () => {
  const clock = createTestClock();
  const sdk = createFakeSdkReadyGate({ clock });
  const waiting = sdk.ready();
  waiting.catch(() => {});
  sdk.resolveReadyAfter(50);
  sdk.cancel();

  await assert.rejects(waiting, { name: "AbortError" });
  assert.equal(clock.pendingCount(), 0);
  assert.equal(sdk.pendingTimerCount(), 0);
  await clock.advanceByAsync(100);
  assert.equal(sdk.status(), "cancelled");
  assert.equal(clock.pendingCount(), 0);
});

test("late completion from an old launch cannot release the fresh launch", async () => {
  const clock = createTestClock();
  const oldSdk = createFakeSdkReadyGate({ clock });
  let launch = 1;
  const oldWork = oldSdk.ready().then(() => {
    if (launch === 1) oldSdk.call("staleContinuation");
  });
  oldSdk.resolveReadyAfter(20);

  launch = 2;
  const freshSdk = createFakeSdkReadyGate({ clock });
  const freshWork = freshSdk.ready().then(() => freshSdk.call("freshContinuation"));
  freshSdk.resolveReadyAfter(40);

  await clock.advanceByAsync(20);
  await oldWork;
  assert.equal(freshSdk.status(), "pending");
  assert.deepEqual(freshSdk.callTrace(), [{ sequence: 1, method: "ready-invoked" }]);
  await clock.advanceByAsync(20);
  await freshWork;
  assert.equal(clock.pendingCount(), 0);
  assert.deepEqual(oldSdk.callTrace().map(({ method }) => method), [
    "ready-invoked",
    "ready-resolved",
  ]);
  assert.deepEqual(freshSdk.callTrace().map(({ method }) => method), [
    "ready-invoked",
    "ready-resolved",
    "freshContinuation",
  ]);
});

test("trace bounds and instance isolation hold through cleanup", async () => {
  const clock = createTestClock();
  const first = createFakeSdkReadyGate({ clock, maxCalls: 2 });
  const second = createFakeSdkReadyGate({ clock });
  const waiting = first.ready();
  waiting.catch(() => {});
  first.call("one");
  first.call("two");
  second.call("unrelated");
  second.resolveReady();
  first.cancel();

  assert.equal(first.callTrace().length, 2);
  assert.equal(first.droppedCallCount(), 2);
  assert.deepEqual(second.callTrace().map(({ method }) => method), ["unrelated", "ready-resolved"]);
  assert.equal(clock.pendingCount(), 0);
  const third = createFakeSdkReadyGate({ clock });
  const thirdWait = third.ready();
  third.resolveReady();
  await thirdWait;
  assert.equal(third.status(), "ready");
});

test("invalid clock, trace bound and method names are refused", () => {
  assert.throws(() => createFakeSdkReadyGate(), TypeError);
  assert.throws(() => createFakeSdkReadyGate({ clock: createTestClock(), maxCalls: 0 }), TypeError);
  const sdk = createFakeSdkReadyGate({ clock: createTestClock() });
  assert.throws(() => sdk.call(""), TypeError);
  assert.throws(() => sdk.call("x".repeat(65)), TypeError);
  assert.deepEqual(sdk.callTrace(), []);
});
