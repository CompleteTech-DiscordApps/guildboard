import assert from "node:assert/strict";
import test from "node:test";
import { createAccessibleShortcutHelp } from "./accessible-shortcut-help.mjs";

const viewer = [
  { id: "board-home", group: "board", groupLabel: "Board", label: "Go to board", shortcut: "Alt+B", equivalent: "Board menu → Open board" },
  { id: "board-search", group: "board", groupLabel: "Board", label: "Search boards", shortcut: "Alt+F", equivalent: "Board menu → Search" },
  { id: "help-open", group: "help", groupLabel: "Help", label: "Open keyboard help", shortcut: "?", equivalent: null },
];
const editor = [
  { id: "board-home", group: "board", groupLabel: "Board", label: "Go to board", shortcut: "Alt+B", equivalent: "Board menu → Open board" },
  { id: "undo", group: "edit", groupLabel: "Edit", label: "Undo change", shortcut: "Ctrl+Z", equivalent: "Edit menu → Undo" },
  { id: "duplicate-name", group: "edit", groupLabel: "Edit", label: "Go to board", shortcut: "Ctrl+Shift+B", equivalent: "Edit menu → Go to board" },
];

function help(options = {}) {
  return createAccessibleShortcutHelp({ inventories: { viewer, editor }, ...options });
}

test("presents caller-supplied commands grouped with literal searchable labels and equivalents", () => {
  const model = help();
  const view = model.open();
  assert.equal(view.role, "dialog");
  assert.equal(view.ariaModal, true);
  assert.deepEqual(view.groups.map(({ label }) => label), ["Board", "Help"]);
  assert.deepEqual(view.groups[0].actions[0], {
    id: "board-home", label: "Go to board", shortcut: "Alt+B",
    equivalent: "Board menu → Open board", equivalentAvailable: true, focused: true,
  });
  assert.equal(view.groups[1].actions[0].equivalent, "Unavailable");
  assert.equal(view.groups[1].actions[0].equivalentAvailable, false);
});

test("search filters task labels, shortcut descriptions and equivalents; clearing restores items", () => {
  const model = help();
  model.open();
  assert.deepEqual(model.setSearch("open board").groups.flatMap((group) => group.actions.map((action) => action.id)), ["board-home"]);
  assert.deepEqual(model.setSearch("alt+f").groups.flatMap((group) => group.actions.map((action) => action.id)), ["board-search"]);
  assert.deepEqual(model.setSearch("no such command").groups, []);
  assert.equal(model.snapshot().emptyMessage, "No matching commands.");
  assert.equal(model.clearSearch().groups.flatMap((group) => group.actions).length, viewer.length);
});

test("preserves focus by action identity across filtering and inventory switches", () => {
  const model = help();
  model.open();
  model.focusAction("board-home");
  assert.equal(model.setSearch("go to board").focusedActionId, "board-home");
  assert.equal(model.setInventory("editor").focusedActionId, "board-home", "shared command identity remains focused");
  assert.equal(model.setSearch("undo").focusedActionId, "undo", "removed filtered identity falls to first result");
  assert.equal(model.setSearch("go to board").focusedActionId, "board-home", "filter changes recover the preferred identity");
  assert.equal(model.setInventory("viewer").focusedActionId, "board-home", "identity survives inventory changes");
});

test("duplicate display names remain distinct by identity", () => {
  const model = help();
  model.open();
  const view = model.setInventory("editor");
  const matching = view.groups.flatMap((group) => group.actions).filter((action) => action.label === "Go to board");
  assert.deepEqual(matching.map((action) => action.id), ["board-home", "duplicate-name"]);
  assert.equal(model.focusAction("duplicate-name").focusedActionId, "duplicate-name");
});

test("replacement inventory handles disappearing actions and omits empty groups", () => {
  const model = help();
  model.open();
  model.focusAction("board-search");
  const view = model.replaceInventory("viewer", [viewer[0], viewer[2]]);
  assert.equal(view.focusedActionId, "board-home");
  assert.deepEqual(view.groups.map(({ id }) => id), ["board", "help"]);
  assert.equal(model.replaceInventory("viewer", []).emptyMessage, "No matching commands.");
  assert.deepEqual(model.snapshot().groups, []);
});

test("dismissal restores a connected opener and falls back when the opener disappears", () => {
  const calls = [];
  const opener = { isConnected: true, focus: () => calls.push("opener") };
  const fallbackFocus = { isConnected: true, focus: () => calls.push("fallback") };
  const model = help({ opener, fallbackFocus });
  model.open();
  assert.equal(model.dismiss().open, false);
  assert.deepEqual(calls, ["opener"]);
  opener.isConnected = false;
  model.open();
  model.dismiss();
  assert.deepEqual(calls, ["opener", "fallback"]);
});

test("rejects duplicate identities and unknown inventory names", () => {
  assert.throws(() => createAccessibleShortcutHelp({ inventories: { viewer: [{ ...viewer[0] }, { ...viewer[0] }] } }), /duplicate action id/);
  assert.throws(() => help().setInventory("moderator"), /viewer or editor/);
});
