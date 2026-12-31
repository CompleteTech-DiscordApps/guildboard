import assert from "node:assert/strict";
import { test } from "node:test";

import { createMotionInterruptFixture } from "./motion-interrupt.mjs";

function makeClock() {
  let nextId = 1;
  const callbacks = new Map();
  const cancelled = [];
  return {
    callbacks,
    cancelled,
    scheduleFrame(callback) {
      const id = nextId++;
      callbacks.set(id, callback);
      return id;
    },
    cancelFrame(id) {
      cancelled.push(id);
      callbacks.delete(id);
    },
  };
}

function makeFixture(options = {}) {
  const clock = makeClock();
  const fixture = createMotionInterruptFixture({
    scheduleFrame: clock.scheduleFrame,
    cancelFrame: clock.cancelFrame,
    ...options,
  });
  return { clock, fixture };
}

function startBoard(fixture, overrides = {}) {
  const { boardId = "board-a", status = "Saving changes", ...details } = {
    boardId: "board-a",
    task: "Review the current draft",
    focus: "status-control",
    destination: { x: 24, y: 48, zoom: 1.25 },
    ...overrides,
  };
  fixture.startBoard(boardId, details);
  fixture.updateStatus(status, true);
}

test("initial reduced motion keeps static feedback and schedules no visual frames", () => {
  const { fixture, clock } = makeFixture({ initialReducedMotion: true });
  startBoard(fixture);
  fixture.startTransition({ x: 80, y: 20, zoom: 2 });

  const state = fixture.getState();
  assert.equal(state.reducedMotion, true);
  assert.equal(state.pendingFrames, 0);
  assert.equal(fixture.pendingVisualWork().length, 0);
  assert.equal(state.board.task, "Review the current draft");
  assert.equal(state.board.focus, "status-control");
  assert.deepEqual(state.board.destination, { x: 80, y: 20, zoom: 2 });
  assert.equal(state.board.status.text, "Saving changes");
  assert.equal(clock.callbacks.size, 0);
});

test("enabling reduced motion retires pending frames and preserves current board state", () => {
  const { fixture, clock } = makeFixture();
  startBoard(fixture);
  fixture.startTransition({ x: 80, y: 20, zoom: 2 });
  const ids = fixture.pendingVisualWork();
  assert.ok(ids.length > 0);

  fixture.setReducedMotion(true);

  const state = fixture.getState();
  assert.equal(state.reducedMotion, true);
  assert.equal(state.board.id, "board-a");
  assert.equal(state.board.task, "Review the current draft");
  assert.equal(state.board.focus, "status-control");
  assert.deepEqual(state.board.destination, { x: 80, y: 20, zoom: 2 });
  assert.equal(state.board.status.text, "Saving changes");
  assert.equal(fixture.pendingVisualWork().length, 0);
  assert.deepEqual(clock.cancelled, ids);
  assert.deepEqual(fixture.staticFeedback(), {
    destination: { x: 80, y: 20, zoom: 2 },
    status: "Saving changes",
    transition: "Transition complete.",
  });
});

test("rapid preference toggles cannot replay an obsolete transition", () => {
  const { fixture, clock } = makeFixture();
  startBoard(fixture);
  fixture.startTransition({ x: 30, y: 70, zoom: 1.5 });
  const oldIds = fixture.pendingVisualWork();
  fixture.setReducedMotion(true);
  fixture.setReducedMotion(false);

  assert.equal(fixture.pendingVisualWork().length, 0);
  assert.deepEqual(fixture.getState().board.destination, { x: 30, y: 70, zoom: 1.5 });
  for (const id of oldIds) assert.ok(!clock.callbacks.has(id), `old frame ${id} was retired`);

  fixture.startTransition({ x: 44, y: 55, zoom: 1.75 });
  assert.ok(fixture.pendingVisualWork().length > 0, "a new transition may start after preferences allow it");
  assert.deepEqual(fixture.getState().board.destination, { x: 44, y: 55, zoom: 1.75 });
});

test("a delayed callback after interruption is inert and cannot replace newer static status", () => {
  const clock = makeClock();
  const fixture = createMotionInterruptFixture({
    scheduleFrame: clock.scheduleFrame,
    cancelFrame: (id) => clock.cancelled.push(id),
  });
  startBoard(fixture);
  fixture.startTransition({ x: 90, y: 10, zoom: 2 });
  const delayed = [...clock.callbacks.values()][0];
  fixture.setReducedMotion(true);
  fixture.updateStatus("Saved");

  delayed();

  assert.equal(fixture.getState().board.status.text, "Saved");
  assert.equal(fixture.pendingVisualWork().length, 0);
  assert.ok(clock.cancelled.length > 0);
});

test("overlapping status updates preserve the latest essential announcement", () => {
  const { fixture } = makeFixture();
  startBoard(fixture);
  fixture.updateStatus("Saving changes", true);
  fixture.updateStatus("Connection interrupted; changes are still pending", true);
  fixture.startProgress();
  fixture.setReducedMotion(true);

  assert.equal(fixture.getState().board.status.text, "Connection interrupted; changes are still pending");
  assert.equal(fixture.staticFeedback().status, "Connection interrupted; changes are still pending");
});

test("cancellation and disposal prevent stale callbacks from affecting a new board", () => {
  const { fixture, clock } = makeFixture();
  startBoard(fixture);
  fixture.startTransition({ x: 90, y: 10, zoom: 2 });
  const delayed = [...clock.callbacks.values()][0];
  fixture.cancel();
  assert.equal(fixture.pendingVisualWork().length, 0);
  fixture.dispose();
  const next = makeFixture().fixture;
  startBoard(next, {
    boardId: "board-b",
    task: "Review the next board",
    focus: "board-heading",
    destination: { x: 0, y: 0, zoom: 1 },
    status: "Ready",
  });

  delayed();

  assert.equal(next.getState().board.id, "board-b");
  assert.equal(next.getState().board.task, "Review the next board");
  assert.equal(next.getState().board.focus, "board-heading");
  assert.equal(next.getState().board.status.text, "Ready");
  assert.deepEqual(next.getState().board.destination, { x: 0, y: 0, zoom: 1 });
});

test("cancelling before reduced motion is enabled does not report a completed transition", () => {
  const { fixture } = makeFixture();
  startBoard(fixture);
  fixture.startTransition({ x: 9, y: 9, zoom: 2 });
  fixture.cancel();
  fixture.setReducedMotion(true);

  assert.deepEqual(fixture.staticFeedback(), {
    destination: null,
    status: "Saving changes",
    transition: "",
  });
});
