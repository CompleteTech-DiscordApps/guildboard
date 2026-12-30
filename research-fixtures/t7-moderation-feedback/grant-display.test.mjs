import assert from "node:assert/strict";
import test from "node:test";
import { createTestClock } from "../../tests/support/clock.mjs";
import { createGrantDisplay } from "./grant-display.mjs";

function setup({ wrapClock } = {}) {
  const baseClock = createTestClock({ initialTime: "2026-12-29T12:00:00.000Z" });
  const callbacks = [];
  const clock = wrapClock
    ? wrapClock(baseClock, callbacks)
    : baseClock;
  const refreshes = [];
  const updates = [];
  const display = createGrantDisplay({
    clock,
    boardId: "board-a",
    refresh: (boardId) => refreshes.push(boardId),
    onChange: (state) => updates.push(state),
  });
  return { clock: baseClock, callbacks, display, refreshes, updates };
}

test("pending request and request outcome remain separate from edit display", () => {
  const { display, refreshes } = setup();
  display.requestPending();
  assert.deepEqual(display.snapshot(), {
    boardId: "board-a",
    requestOutcome: "pending",
    feedback: "Drawing request pending moderator response.",
    editDisplay: "unavailable",
    grantFeedback: "No confirmed grant.",
    grantId: null,
  });

  display.settleRequest("unknown");
  assert.equal(display.snapshot().requestOutcome, "unknown");
  assert.equal(display.snapshot().editDisplay, "unavailable");
  assert.deepEqual(refreshes, ["board-a"]);
  display.dispose();
});

test("only confirmed server remaining time is displayed; advisory updates are minute-bounded", () => {
  const { clock, display, updates, refreshes } = setup();
  assert.equal(display.confirmGrant({ forBoardId: "board-a", grantId: "g1", remainingMs: 125_000 }), true);
  assert.equal(display.snapshot().editDisplay, "available");
  assert.equal(display.snapshot().grantFeedback, "About 3 minutes remaining.");
  const updateCount = updates.length;

  clock.advanceBy(1_000);
  assert.equal(updates.length, updateCount, "no per-second display announcements");
  clock.advanceBy(5_000);
  assert.equal(display.snapshot().grantFeedback, "About 2 minutes remaining.");
  assert.equal(updates.length, updateCount + 1);
  assert.deepEqual(refreshes, []);

  clock.advanceBy(119_000);
  assert.equal(display.snapshot().editDisplay, "unavailable");
  assert.equal(display.snapshot().grantId, null);
  assert.equal(display.snapshot().grantFeedback, "Grant expired; refresh requested.");
  assert.deepEqual(refreshes, ["board-a"]);
  display.dispose();
});

test("renewal uncertainty withdraws current status and requests refreshed feedback", () => {
  const { display, refreshes } = setup();
  display.confirmGrant({ forBoardId: "board-a", grantId: "g1", remainingMs: 600_000 });
  display.renewalPending();
  assert.equal(display.snapshot().editDisplay, "unavailable");
  assert.equal(display.snapshot().grantId, null);
  assert.equal(display.snapshot().grantFeedback, "Grant renewal unconfirmed; refresh requested.");
  assert.deepEqual(refreshes, ["board-a"]);
  display.dispose();
});

test("clock suspension makes timing uncertain and cannot extend a grant", () => {
  const { clock, display, refreshes } = setup();
  display.confirmGrant({ forBoardId: "board-a", grantId: "g1", remainingMs: 30_000 });
  clock.setAvailable(false);
  clock.advanceBy(30_000);
  assert.equal(display.snapshot().editDisplay, "unavailable");
  assert.equal(display.snapshot().grantId, null);
  assert.equal(display.snapshot().grantFeedback, "Grant timing unavailable; refresh requested.");
  assert.deepEqual(refreshes, ["board-a"]);
  display.dispose();
});

test("time jumps expire immediately; a replaced grant owns the only timer", () => {
  const { clock, display, refreshes } = setup();
  display.confirmGrant({ forBoardId: "board-a", grantId: "g1", remainingMs: 90_000 });
  display.confirmGrant({ forBoardId: "board-a", grantId: "g2", remainingMs: 180_000 });
  assert.equal(clock.pendingCount(), 1);
  assert.equal(display.snapshot().grantId, "g2");
  clock.advanceBy(180_000);
  assert.equal(display.snapshot().editDisplay, "unavailable");
  assert.deepEqual(refreshes, ["board-a"]);
  display.dispose();
  assert.equal(clock.pendingCount(), 0);
});

test("late callback after switching boards cannot restore the old board grant", () => {
  const { display, callbacks, refreshes } = setup({
    wrapClock(clock, saved) {
      return {
        ...clock,
        setTimeout(callback, delay) {
          saved.push(callback);
          return clock.setTimeout(callback, delay);
        },
      };
    },
  });
  display.confirmGrant({ forBoardId: "board-a", grantId: "g1", remainingMs: 60_000 });
  const lateCallback = callbacks[0];
  display.switchBoard("board-b");
  lateCallback();
  assert.equal(display.snapshot().boardId, "board-b");
  assert.equal(display.snapshot().grantId, null);
  assert.equal(display.snapshot().editDisplay, "unavailable");
  assert.deepEqual(refreshes, ["board-b"]);
  display.dispose();
});

test("repeated confirmations are idempotent and withdrawal needs matching current grant", () => {
  const { clock, display, updates } = setup();
  assert.equal(display.confirmGrant({ forBoardId: "board-a", grantId: "g1", remainingMs: 60_000 }), true);
  const countAfterFirst = updates.length;
  assert.equal(display.confirmGrant({ forBoardId: "board-a", grantId: "g1", remainingMs: 50_000 }), false);
  assert.equal(updates.length, countAfterFirst);
  assert.equal(display.confirmWithdrawal({ forBoardId: "board-a", grantId: "old" }), false);
  assert.equal(display.snapshot().editDisplay, "available");
  assert.equal(display.confirmWithdrawal({ forBoardId: "board-a", grantId: "g1" }), true);
  assert.equal(display.snapshot().grantFeedback, "Grant withdrawal confirmed.");
  assert.equal(clock.pendingCount(), 0);
  display.dispose();
});

test("cleanup cancels timers and ignores later feedback", () => {
  const { clock, display, refreshes, updates } = setup();
  display.confirmGrant({ forBoardId: "board-a", grantId: "g1", remainingMs: 60_000 });
  display.dispose();
  const countAtDispose = updates.length;
  assert.equal(clock.pendingCount(), 0);
  assert.equal(display.confirmGrant({ forBoardId: "board-a", grantId: "g2", remainingMs: 90_000 }), false);
  display.timingUncertain();
  assert.equal(updates.length, countAtDispose);
  assert.deepEqual(refreshes, []);
});
