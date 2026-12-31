import assert from "node:assert/strict";
import { test } from "node:test";

import { createTimedFeedback } from "./accessible-timed-feedback.mjs";

function makeClock() {
  let time = 0;
  let nextId = 0;
  const timers = new Map();
  const callbacks = new Map();
  return {
    now: () => time,
    setTimeout(callback, delay) {
      const id = ++nextId;
      timers.set(id, { callback, at: time + delay });
      callbacks.set(id, callback);
      return id;
    },
    clearTimeout(id) { timers.delete(id); },
    advanceTo(target) {
      assert.ok(target >= time, "clock cannot move backward");
      while (true) {
        const due = [...timers.entries()]
          .filter(([, timer]) => timer.at <= target)
          .sort((a, b) => a[1].at - b[1].at || a[0] - b[0])[0];
        if (!due) break;
        const [id, timer] = due;
        timers.delete(id);
        time = timer.at;
        timer.callback();
      }
      time = target;
    },
    fireEvenIfCleared(id) { callbacks.get(id)?.(); },
    timerIds() { return [...timers.keys()]; },
  };
}

function fixture() {
  const clock = makeClock();
  const changes = [];
  const model = createTimedFeedback({
    now: clock.now,
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout,
    onChange: (messages) => changes.push(messages),
  });
  return { clock, model, changes };
}

test("transient feedback remains through the exact deadline and expires after it", () => {
  const { clock, model } = fixture();
  model.add({ id: "saved", text: "Saved", lifetimeMs: 100 });
  clock.advanceTo(99);
  assert.equal(model.list().length, 1);
  clock.advanceTo(100);
  assert.deepEqual(model.list(), []);
});

test("hover and focus pauses are independent and resume with the exact remaining time", () => {
  const { clock, model } = fixture();
  model.add({ id: "notice", text: "Updated", lifetimeMs: 100 });
  clock.advanceTo(30);
  model.setPause("hover", true);
  clock.advanceTo(80);
  model.setPause("focus", true);
  model.setPause("hover", false);
  clock.advanceTo(300);
  assert.equal(model.list()[0].text, "Updated");
  assert.equal(model.list()[0].paused, true);
  model.setPause("focus", false);
  clock.advanceTo(369);
  assert.equal(model.list().length, 1);
  clock.advanceTo(370);
  assert.equal(model.list().length, 0);
});

test("new messages inherit active pause reasons without starting their lifetime", () => {
  const { clock, model } = fixture();
  model.setPause("focus", true);
  model.add({ id: "during-focus", text: "Changed", lifetimeMs: 25 });
  clock.advanceTo(500);
  assert.equal(model.list()[0].paused, true);
  model.setPause("focus", false);
  clock.advanceTo(524);
  assert.equal(model.list().length, 1);
  clock.advanceTo(525);
  assert.equal(model.list().length, 0);
});

test("actionable feedback is retained until explicit dismissal", () => {
  const { clock, model } = fixture();
  model.add({ id: "retry", text: "Retry save", lifetimeMs: 10, actionable: true });
  clock.advanceTo(10000);
  assert.deepEqual(model.list().map(({ id, text }) => ({ id, text })), [
    { id: "retry", text: "Retry save" },
  ]);
  assert.equal(model.remove("retry"), true);
  assert.equal(model.remove("retry"), false);
  assert.deepEqual(model.list(), []);
});

test("a delayed callback for a replaced ID cannot dismiss its replacement", () => {
  const { clock, model } = fixture();
  model.add({ id: "status", text: "Old", lifetimeMs: 10 });
  const oldTimer = clock.timerIds()[0];
  clock.advanceTo(4);
  model.add({ id: "status", text: "Replacement", lifetimeMs: 30 });
  clock.fireEvenIfCleared(oldTimer);
  assert.equal(model.list()[0].text, "Replacement");
  clock.advanceTo(33);
  assert.equal(model.list()[0].text, "Replacement");
  clock.advanceTo(34);
  assert.deepEqual(model.list(), []);
});

test("a replacement created during a pause keeps the full new lifetime", () => {
  const { clock, model } = fixture();
  model.add({ id: "status", text: "Old", lifetimeMs: 10 });
  const oldTimer = clock.timerIds()[0];
  model.setPause("hover", true);
  clock.advanceTo(10);
  model.add({ id: "status", text: "Replacement", lifetimeMs: 20 });
  clock.fireEvenIfCleared(oldTimer);
  model.setPause("hover", false);
  clock.advanceTo(29);
  assert.equal(model.list()[0].text, "Replacement");
  clock.advanceTo(30);
  assert.deepEqual(model.list(), []);
});

test("board changes discard scoped text and its timer while keeping unscoped feedback", () => {
  const { clock, model } = fixture();
  model.changeScope("board-a");
  model.add({ id: "private-a", text: "Board A status", lifetimeMs: 100, scope: "board-a" });
  model.add({ id: "private-b", text: "Other status", lifetimeMs: 100, scope: "board-b" });
  model.add({ id: "global", text: "Connection restored", lifetimeMs: 100, scope: null });
  assert.equal(model.changeScope("board-b"), true);
  assert.deepEqual(model.list().map(({ id }) => id), ["private-b", "global"]);
  assert.equal(model.changeScope("board-b"), false);
  clock.advanceTo(100);
  assert.deepEqual(model.list(), []);
});

test("repeated removal and invalid inputs are safe", () => {
  const { model } = fixture();
  assert.throws(() => model.add({ id: "", text: "x", lifetimeMs: 1 }), TypeError);
  assert.throws(() => model.add({ id: "x", text: "x", lifetimeMs: -1 }), RangeError);
  assert.throws(() => model.setPause("grant-expiry", true), TypeError);
  assert.equal(model.remove("missing"), false);
  model.add({ id: "one", text: "One", lifetimeMs: 20 });
  assert.equal(model.remove("one"), true);
  assert.equal(model.remove("one"), false);
});

