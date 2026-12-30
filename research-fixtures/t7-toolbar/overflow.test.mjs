import assert from "node:assert/strict";
import test from "node:test";
import { createToolbarController, partitionActions } from "./overflow.mjs";

const action = (id, width, eligible = true, label = id) => ({ id, label, width, eligible });
const ids = (items) => items.map(({ id }) => id);
const layout = (availableWidth, triggerWidth = 32, gap = 4) => ({ availableWidth, triggerWidth, gap });

function assertEveryEligibleActionOnce(result, actions) {
  const expected = actions.filter(({ eligible = true }) => eligible).map(({ id }) => id);
  const placed = [...ids(result.visible), ...ids(result.overflow)];
  assert.deepEqual(placed, expected);
  assert.equal(new Set(placed).size, placed.length);
}

test("fits all actions at the exact measured boundary without reserving a trigger", () => {
  const actions = [action("select", 36), action("pen", 48), action("text", 52)];
  const result = partitionActions(actions, layout(144));
  assert.equal(result.status, "fit");
  assert.deepEqual(ids(result.visible), ["select", "pen", "text"]);
  assert.deepEqual(ids(result.overflow), []);
  assert.equal(result.triggerVisible, false);
  assertEveryEligibleActionOnce(result, actions);
});

test("one unit below the all-visible boundary reserves the trigger and preserves order", () => {
  const actions = [action("select", 36), action("pen", 48), action("text", 52)];
  const result = partitionActions(actions, layout(143));
  assert.equal(result.status, "overflow");
  assert.deepEqual(ids(result.visible), ["select", "pen"]);
  assert.deepEqual(ids(result.overflow), ["text"]);
  assert.equal(result.triggerVisible, true);
  assert.equal(result.usedWidth, 124); // 36 + 4 + 48 + 4 + 32
  assertEveryEligibleActionOnce(result, actions);
});

test("long translated labels use caller-supplied measured widths", () => {
  const actions = [
    action("select", 41, true, "Seleccionar objeto"),
    action("pen", 129, true, "Werkzeug für freihändiges Zeichnen"),
    action("text", 174, true, "Ajouter une zone de texte"),
  ];
  const result = partitionActions(actions, layout(200));
  assert.deepEqual(ids(result.visible), ["select"]);
  assert.deepEqual(ids(result.overflow), ["pen", "text"]);
  assertEveryEligibleActionOnce(result, actions);
});

test("no eligible commands produce no empty trigger", () => {
  const actions = [action("pen", 40, false), action("text", 60, false)];
  const result = partitionActions(actions, layout(80));
  assert.equal(result.status, "empty");
  assert.deepEqual(ids(result.visible), []);
  assert.deepEqual(ids(result.overflow), []);
  assert.equal(result.triggerVisible, false);
  assertEveryEligibleActionOnce(result, actions);
});

test("an action exactly fits beside the reserved trigger", () => {
  const actions = [action("select", 48), action("pen", 40)];
  const result = partitionActions(actions, layout(84)); // 48 + 4 + 32
  assert.deepEqual(ids(result.visible), ["select"]);
  assert.deepEqual(ids(result.overflow), ["pen"]);
  assert.equal(result.usedWidth, 84);
  assertEveryEligibleActionOnce(result, actions);
});

test("the trigger alone fits when no action can fit beside it", () => {
  const actions = [action("select", 40), action("pen", 40)];
  const result = partitionActions(actions, layout(32));
  assert.equal(result.status, "overflow");
  assert.equal(result.triggerVisible, true);
  assert.equal(result.needsAlternateAccess, false);
  assert.deepEqual(ids(result.visible), []);
  assert.deepEqual(ids(result.overflow), ["select", "pen"]);
  assert.equal(result.usedWidth, 32);
  assertEveryEligibleActionOnce(result, actions);
});

test("insufficient space for the trigger reports alternate access and drops nothing", () => {
  const actions = [action("select", 40), action("pen", 40)];
  const result = partitionActions(actions, layout(31));
  assert.equal(result.status, "insufficient-space");
  assert.equal(result.triggerVisible, false);
  assert.equal(result.needsAlternateAccess, true);
  assert.deepEqual(ids(result.visible), []);
  assert.deepEqual(ids(result.overflow), ["select", "pen"]);
  assertEveryEligibleActionOnce(result, actions);
});

test("focus moves to the trigger when the focused action becomes overflowed and returns on close", () => {
  const actions = [action("select", 30), action("pen", 30), action("text", 30)];
  const toolbar = createToolbarController(actions, layout(98), "pen");
  assert.equal(toolbar.state.focusId, "pen");

  const narrow = toolbar.update(actions, layout(66));
  assert.deepEqual(ids(narrow.visible), ["select"]);
  assert.deepEqual(ids(narrow.overflow), ["pen", "text"]);
  assert.equal(narrow.focusId, "trigger");

  const opened = toolbar.open();
  assert.equal(opened.menuOpen, true);
  assert.equal(opened.focusId, "pen");
  const closed = toolbar.close();
  assert.equal(closed.menuOpen, false);
  assert.equal(closed.focusId, "trigger");
  assertEveryEligibleActionOnce(closed, actions);
});

test("permission changes while open move focus off a revoked action or close an emptied menu", () => {
  const actions = [action("select", 20), action("pen", 30), action("text", 30), action("eraser", 30)];
  const toolbar = createToolbarController(actions, layout(66), "select");
  toolbar.open(); // focus starts on the first overflow command, pen
  assert.equal(toolbar.state.focusId, "pen");

  const afterRevoke = toolbar.update([
    action("select", 20), action("pen", 30, false), action("text", 30), action("eraser", 30),
  ], layout(66));
  assert.equal(afterRevoke.menuOpen, true);
  assert.equal(afterRevoke.focusId, "text");
  assert.deepEqual(ids(afterRevoke.overflow), ["text", "eraser"]);

  const emptied = toolbar.update([
    action("select", 20), action("pen", 30, false), action("text", 30, false), action("eraser", 30, false),
  ], layout(66));
  assert.equal(emptied.menuOpen, false);
  assert.equal(emptied.focusId, "select");
  assert.deepEqual(ids(emptied.overflow), []);
});

test("repeated narrow and wide transitions stay ordered, unique and focus-safe", () => {
  const actions = [action("select", 28), action("pen", 32), action("text", 36), action("eraser", 40)];
  const toolbar = createToolbarController(actions, layout(200), "text");
  for (const width of [74, 200, 70, 200, 66, 200]) {
    const state = toolbar.update(actions, layout(width));
    assertEveryEligibleActionOnce(state, actions);
    assert.ok(state.focusId === "toolbar" || state.focusId === "trigger" || state.visible.some(({ id }) => id === state.focusId) || state.overflow.some(({ id }) => id === state.focusId));
    if (state.focusId === "trigger") assert.equal(state.triggerVisible, true);
  }
  assert.deepEqual(ids(toolbar.state.visible), ids(actions));
  assert.equal(toolbar.state.focusId, "select");
});

test("invalid widths and duplicate ids fail before a partition is returned", () => {
  assert.throws(() => partitionActions([action("pen", 10)], layout(Number.NaN)), /availableWidth/);
  assert.throws(() => partitionActions([action("pen", -1)], layout(100)), /action pen/);
  assert.throws(() => partitionActions([action("pen", 10), action("pen", 20)], layout(100)), /duplicate action id/);
});
