import assert from "node:assert/strict";
import { test } from "node:test";

import { createPointerActivationTrace } from "./accessible-pointer-cancel.mjs";

function fixture() {
  const trace = createPointerActivationTrace();
  trace.registerControl({ id: "save" });
  trace.changeBoard("board-a");
  return trace;
}

const down = (trace, pointerId = 1, targetId = "save", boardId = "board-a") =>
  trace.pointerDown({ pointerId, targetId, boardId });
const up = (trace, pointerId = 1, targetId = "save", boardId = "board-a") =>
  trace.pointerUp({ pointerId, targetId, boardId });

test("a press released on its original target produces one intent", () => {
  const trace = fixture();
  down(trace);
  up(trace);
  up(trace);
  assert.deepEqual(trace.intents().map(({ source, targetId, boardId }) => ({ source, targetId, boardId })), [
    { source: "pointer", targetId: "save", boardId: "board-a" },
  ]);
});

test("leaving cancels permanently, including after reentry", () => {
  const trace = fixture();
  down(trace);
  trace.pointerMove({ pointerId: 1, targetId: "outside" });
  trace.pointerMove({ pointerId: 1, targetId: "save" });
  up(trace);
  assert.deepEqual(trace.intents(), []);
});

test("only the first simultaneous pointer owns the contact", () => {
  const trace = fixture();
  down(trace, 1);
  down(trace, 2);
  up(trace, 2);
  up(trace, 1);
  assert.equal(trace.intents().length, 1);
  assert.equal(trace.intents()[0].source, "pointer");
});

test("explicit cancellation, lost capture, and interrupted touch do not activate", () => {
  for (const cancel of [
    (trace) => trace.pointerCancel({ pointerId: 1 }),
    (trace) => trace.lostPointerCapture({ pointerId: 1 }),
  ]) {
    const trace = fixture();
    down(trace);
    cancel(trace);
    up(trace);
    assert.deepEqual(trace.intents(), []);
  }

  const touch = fixture();
  down(touch, 9);
  touch.pointerCancel({ pointerId: 9 });
  up(touch, 9);
  assert.deepEqual(touch.intents(), []);
});

test("removing or disabling the original control cancels its contact", () => {
  const removed = fixture();
  down(removed);
  removed.removeControl("save");
  up(removed);
  assert.deepEqual(removed.intents(), []);

  const disabled = fixture();
  down(disabled);
  disabled.setDisabled("save", true);
  up(disabled);
  assert.deepEqual(disabled.intents(), []);
});

test("re-enabling a control does not revive a press canceled by disabling", () => {
  const trace = fixture();
  down(trace);
  trace.setDisabled("save", true);
  trace.setDisabled("save", false);
  up(trace);
  assert.deepEqual(trace.intents(), []);
});

test("a recycled control ID cannot inherit the removed control's press", () => {
  const trace = fixture();
  down(trace);
  trace.removeControl("save");
  trace.registerControl({ id: "save" });
  up(trace);
  assert.deepEqual(trace.intents(), []);
});

test("board changes cancel held contacts and late releases", () => {
  const trace = fixture();
  down(trace);
  trace.changeBoard("board-b");
  up(trace, 1, "save", "board-b");
  assert.deepEqual(trace.intents(), []);
});

test("a following synthetic click is deduplicated while keyboard activation remains separate", () => {
  const trace = fixture();
  down(trace);
  up(trace);
  trace.syntheticClick({ targetId: "save", boardId: "board-a" });
  trace.keyboardActivate({ targetId: "save", boardId: "board-a" });
  assert.deepEqual(trace.intents().map(({ source }) => source), ["pointer", "keyboard"]);
});

test("a click without a preceding pointer activation and invalid controls are observable safely", () => {
  const trace = fixture();
  trace.syntheticClick({ targetId: "save", boardId: "board-a" });
  trace.setDisabled("save", true);
  trace.keyboardActivate({ targetId: "save", boardId: "board-a" });
  assert.deepEqual(trace.intents().map(({ source }) => source), ["click"]);
});
