import assert from "node:assert/strict";
import { test } from "node:test";
import { createTestClock } from "../support/clock.mjs";
import { createFixtureAbortTree } from "../support/fixture-abort-tree.mjs";

test("parent shutdown cancels active attempts and descendants with a bounded reason", () => {
  const clock = createTestClock();
  const tree = createFixtureAbortTree(clock);
  const attempt = tree.startAttempt();
  const child = attempt.child();

  tree.shutdown();

  assert.equal(attempt.signal.aborted, true);
  assert.equal(child.signal.aborted, true);
  assert.equal(attempt.signal.reason, "parent-shutdown");
  assert.equal(child.signal.reason, "parent-shutdown");
  assert.deepEqual(tree.snapshot(), { activeScopes: 0, pendingDeadlines: 0 });
  assert.equal(clock.pendingCount(), 0);
});

test("a timed out child does not cancel its attempt or siblings", () => {
  const clock = createTestClock();
  const tree = createFixtureAbortTree(clock);
  const attempt = tree.startAttempt();
  const slow = attempt.child({ deadlineMs: 7 });
  const sibling = attempt.child();

  clock.advanceBy(7);

  assert.equal(slow.signal.aborted, true);
  assert.equal(slow.signal.reason, "deadline");
  assert.equal(attempt.signal.aborted, false);
  assert.equal(sibling.signal.aborted, false);
  assert.deepEqual(tree.snapshot(), { activeScopes: 2, pendingDeadlines: 0 });
  tree.shutdown();
});

test("early completion releases deadlines and parent listeners", () => {
  const clock = createTestClock();
  const tree = createFixtureAbortTree(clock);
  const attempt = tree.startAttempt({ deadlineMs: 20 });
  const child = attempt.child({ deadlineMs: 10 });

  assert.equal(tree.snapshot().pendingDeadlines, 2);
  assert.equal(attempt.complete(), true);

  assert.equal(attempt.signal.aborted, false);
  assert.equal(child.signal.aborted, false);
  assert.deepEqual(tree.snapshot(), { activeScopes: 0, pendingDeadlines: 0 });
  assert.equal(clock.pendingCount(), 0);
  clock.advanceBy(20);
  assert.equal(attempt.signal.aborted, false);
  tree.shutdown();
});

test("manual cancellation and a simultaneous deadline record only the first reason", () => {
  const clock = createTestClock();
  const tree = createFixtureAbortTree(clock);
  const attempt = tree.startAttempt({ deadlineMs: 5 });

  assert.equal(attempt.cancel(), true);
  clock.advanceBy(5);

  assert.equal(attempt.signal.aborted, true);
  assert.equal(attempt.signal.reason, "manual");
  assert.deepEqual(tree.snapshot(), { activeScopes: 0, pendingDeadlines: 0 });
  tree.shutdown();
});

test("deadline wins when it fires before a manual cancellation at the same clock time", () => {
  const clock = createTestClock();
  const tree = createFixtureAbortTree(clock);
  const attempt = tree.startAttempt({ deadlineMs: 5 });

  clock.advanceBy(5);
  assert.equal(attempt.cancel(), false);

  assert.equal(attempt.signal.reason, "deadline");
  assert.deepEqual(tree.snapshot(), { activeScopes: 0, pendingDeadlines: 0 });
  tree.shutdown();
});

test("a late settlement from a completed attempt cannot cancel a replacement", () => {
  const clock = createTestClock();
  const tree = createFixtureAbortTree(clock);
  const oldAttempt = tree.startAttempt();
  assert.equal(oldAttempt.complete(), true);
  const replacement = tree.startAttempt();

  assert.equal(oldAttempt.complete(), false);
  assert.equal(oldAttempt.cancel(), false);
  assert.equal(replacement.signal.aborted, false);
  assert.deepEqual(tree.snapshot(), { activeScopes: 1, pendingDeadlines: 0 });
  tree.shutdown();
});

test("a late completion after an old attempt times out cannot cancel a replacement", () => {
  const clock = createTestClock();
  const tree = createFixtureAbortTree(clock);
  const oldAttempt = tree.startAttempt({ deadlineMs: 2 });
  clock.advanceBy(2);
  const replacement = tree.startAttempt();

  assert.equal(oldAttempt.complete(), false);
  assert.equal(oldAttempt.signal.reason, "deadline");
  assert.equal(replacement.signal.aborted, false);
  assert.deepEqual(tree.snapshot(), { activeScopes: 1, pendingDeadlines: 0 });
  tree.shutdown();
});

test("scope bound rejects admission without disturbing active scopes", () => {
  const clock = createTestClock();
  const tree = createFixtureAbortTree(clock, { maxActiveScopes: 2 });
  const attempt = tree.startAttempt();
  const child = attempt.child({ deadlineMs: 10 });

  assert.throws(() => attempt.child(), RangeError);
  assert.equal(child.signal.aborted, false);
  assert.deepEqual(tree.snapshot(), { activeScopes: 2, pendingDeadlines: 1 });
  tree.shutdown();
  assert.equal(clock.pendingCount(), 0);
});

test("timer admission failure releases the new scope and parent listener", () => {
  const clock = createTestClock({ maxTimers: 1 });
  const tree = createFixtureAbortTree(clock);
  const attempt = tree.startAttempt({ deadlineMs: 10 });

  assert.throws(() => attempt.child({ deadlineMs: 20 }), RangeError);
  assert.deepEqual(tree.snapshot(), { activeScopes: 1, pendingDeadlines: 1 });
  assert.equal(clock.pendingCount(), 1);
  assert.equal(attempt.signal.aborted, false);
  tree.shutdown();
  assert.equal(clock.pendingCount(), 0);
});

test("parallel fixture instances isolate attempts, shutdown and timers", () => {
  const firstClock = createTestClock();
  const secondClock = createTestClock();
  const first = createFixtureAbortTree(firstClock);
  const second = createFixtureAbortTree(secondClock);
  const firstAttempt = first.startAttempt({ deadlineMs: 3 });
  const secondAttempt = second.startAttempt({ deadlineMs: 8 });

  firstClock.advanceBy(3);
  first.shutdown();

  assert.equal(firstAttempt.signal.reason, "deadline");
  assert.equal(secondAttempt.signal.aborted, false);
  assert.equal(second.snapshot().pendingDeadlines, 1);
  assert.equal(secondClock.pendingCount(), 1);
  second.shutdown();
  assert.equal(secondAttempt.signal.reason, "parent-shutdown");
  assert.equal(secondClock.pendingCount(), 0);
});

test("arbitrary cancellation reasons are not retained", () => {
  const clock = createTestClock();
  const tree = createFixtureAbortTree(clock);
  const attempt = tree.startAttempt();
  const secret = new Error("synthetic detail");

  assert.equal(attempt.cancel(secret), true);

  assert.equal(attempt.signal.reason, "manual");
  assert.notEqual(attempt.signal.reason, secret);
  tree.shutdown();
});
