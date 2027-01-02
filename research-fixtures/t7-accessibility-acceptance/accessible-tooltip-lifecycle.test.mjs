import assert from "node:assert/strict";
import { test } from "node:test";

import { createAccessibleTooltipLifecycle } from "./accessible-tooltip-lifecycle.mjs";

function controls() {
  return [
    { id: "undo", accessibleName: "Undo", helpText: "Caller supplied: undo the last action." },
    { id: "redo", accessibleName: "Redo", helpText: "Caller supplied: restore the undone action." },
    { id: "locked", accessibleName: "Lock board", helpText: "Caller supplied: lock this board.", disabled: true },
  ];
}

function fixture() {
  return createAccessibleTooltipLifecycle({ boardId: "board-a", controls: controls() });
}

function control(model, id) {
  return model.snapshot().controls.find((entry) => entry.id === id);
}

test("focus and hover add caller text as a description while the accessible name stays stable", () => {
  const model = fixture();
  assert.equal(control(model, "undo").accessibleName, "Undo");
  assert.equal(control(model, "undo").description, null);

  model.focus("undo");
  assert.equal(control(model, "undo").accessibleName, "Undo");
  assert.equal(control(model, "undo").description, "Caller supplied: undo the last action.");
  assert.equal(control(model, "undo").helpVisible, true);

  model.blur("undo");
  model.pointerEnter("undo");
  assert.equal(control(model, "undo").accessibleName, "Undo");
  assert.equal(control(model, "undo").description, "Caller supplied: undo the last action.");
  model.pointerLeave("undo");
  assert.equal(control(model, "undo").description, null);
});

test("pointer can move from the trigger onto its help without closing it", () => {
  const model = fixture();
  model.pointerEnter("undo");
  model.pointerLeave("undo", "help");
  model.pointerEnterHelp("undo");
  assert.equal(model.snapshot().visibleId, "undo");
  assert.equal(model.snapshot().pointerOnHelp, true);
  assert.equal(control(model, "undo").description, "Caller supplied: undo the last action.");

  model.pointerLeaveHelp("undo");
  assert.equal(model.snapshot().visibleId, null);
});

test("Escape dismisses without clearing focus and a leave-return cycle reopens help", () => {
  const model = fixture();
  model.focus("undo");
  const hidden = model.escape();
  assert.equal(hidden.dismissed, true);
  assert.equal(hidden.visibleId, null);
  assert.equal(control(model, "undo").accessibleName, "Undo");

  model.blur("undo");
  assert.equal(model.snapshot().dismissed, false);
  model.focus("undo");
  assert.equal(model.snapshot().visibleId, "undo");
  assert.equal(control(model, "undo").description, "Caller supplied: undo the last action.");
});

test("keyboard and pointer ownership reconcile across rapid movement between triggers", () => {
  const model = fixture();
  model.focus("undo");
  model.pointerEnter("undo");
  model.pointerEnter("redo");
  assert.equal(model.snapshot().visibleId, "undo", "keyboard ownership has priority while focused");
  model.pointerLeave("redo");
  assert.equal(model.snapshot().visibleId, "undo", "leaving hover does not dismiss keyboard help");
  model.blur("undo");
  assert.equal(model.snapshot().visibleId, null);

  model.pointerEnter("undo");
  model.pointerEnter("redo");
  assert.equal(model.snapshot().visibleId, "redo");
  assert.equal(control(model, "undo").description, null);
  assert.equal(control(model, "redo").description, "Caller supplied: restore the undone action.");
});

test("disabled and removed controls cannot retain focus, hover, or delayed ownership", () => {
  const model = fixture();
  model.focus("locked");
  model.pointerEnter("locked");
  assert.equal(model.snapshot().visibleId, null);

  model.focus("undo");
  model.pointerEnter("undo");
  const pending = model.queuePointerEnter("redo");
  model.removeControl("undo");
  assert.equal(model.snapshot().visibleId, null);
  assert.equal(model.commitPointerEnter(pending).visibleId, "redo", "still-valid queued target can take ownership");

  model.removeControl("redo");
  assert.equal(model.snapshot().visibleId, null);
  assert.deepEqual(model.snapshot().controls.map((entry) => entry.id), ["locked"]);
});

test("board changes clear prior owners and reject delayed work from the previous board", () => {
  const model = fixture();
  model.pointerEnter("undo");
  const delayed = model.queuePointerEnter("redo");
  const state = model.changeBoard("board-b", [
    { id: "undo", accessibleName: "Undo on board B", helpText: "New board content." },
  ]);
  assert.equal(state.boardId, "board-b");
  assert.equal(state.visibleId, null);
  assert.equal(model.commitPointerEnter(delayed).visibleId, null);

  model.focus("undo");
  assert.equal(control(model, "undo").accessibleName, "Undo on board B");
  assert.equal(control(model, "undo").description, "New board content.");
});

test("stale delayed callbacks cannot steal hover after newer movement or cancellation", () => {
  const model = fixture();
  const first = model.queuePointerEnter("undo");
  const second = model.queuePointerEnter("redo");
  assert.equal(model.commitPointerEnter(first).visibleId, null);
  assert.equal(model.commitPointerEnter(second).visibleId, "redo");

  const stale = model.queuePointerEnter("undo");
  model.pointerLeave("redo");
  assert.equal(model.commitPointerEnter(stale).visibleId, null);
  assert.equal(model.snapshot().pendingPointerGeneration, null);
});

test("explicit help action provides touch access and toggles without changing the control name", () => {
  const model = fixture();
  assert.equal(model.activateHelp("undo").visibleId, "undo");
  assert.equal(control(model, "undo").accessibleName, "Undo");
  assert.equal(control(model, "undo").description, "Caller supplied: undo the last action.");
  assert.equal(model.activateHelp("undo").visibleId, null);
  assert.equal(model.activateHelp("locked").visibleId, null);
});

test("invalid and duplicate controls are rejected before a lifecycle is created", () => {
  assert.throws(
    () => createAccessibleTooltipLifecycle({ boardId: "board-a", controls: [{ id: "x" }] }),
    /accessibleName/,
  );
  assert.throws(
    () => createAccessibleTooltipLifecycle({ boardId: "board-a", controls: [
      { id: "x", accessibleName: "X", helpText: "one" },
      { id: "x", accessibleName: "X", helpText: "two" },
    ] }),
    /unique/,
  );
});
