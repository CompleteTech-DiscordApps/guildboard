import assert from "node:assert/strict";
import test from "node:test";
import { createAccessibleShortcutHelp } from "./accessible-shortcut-help.mjs";
import { auditShortcutInventory } from "./shortcut-inventory-conflicts.mjs";

const help = (id) => ({
  id, group: "board", groupLabel: "Board", label: "Find", shortcut: "Display only",
});
const chord = { key: "K", modifiers: ["Alt", "Control", "Shift"] };
const binding = (actionId, contexts, input = chord) => ({ actionId, contexts, chord: input });
const clean = { ambiguous: [], reservedCollisions: [], unmatchedHelp: [] };

function audit(overrides) {
  return auditShortcutInventory({
    inventories: {},
    bindings: [],
    contextCombinations: [["viewer"], ["editor"]],
    reservedBindings: [],
    ...overrides,
  });
}

test("each modifier permutation collides with the original chord", () => {
  for (const first of chord.modifiers) {
    for (const second of chord.modifiers) {
      if (first === second) continue;
      const third = chord.modifiers.find((value) => value !== first && value !== second);
      const permuted = { key: "K", modifiers: [first, second, third] };
      assert.deepEqual(audit({
        bindings: [binding("find", ["viewer"], permuted), binding("open", [])],
      }), {
        ...clean,
        ambiguous: [{ contexts: ["viewer"], chord, actionIds: ["find", "open"] }],
      });
    }
  }
});

test("overlap reports distinct IDs once per active combination, including host conflicts", () => {
  const input = {
    inventories: { editor: [help("find"), help("edit"), help("move")] },
    bindings: [
      binding("find", ["board"]), binding("find", ["editor", "board"]),
      binding("edit", ["editor", "outline"]), binding("move", ["outline"]),
    ],
    contextCombinations: [
      ["viewer", "board"], ["editor", "board"], ["editor", "outline", "board"], ["board", "editor", "outline"],
    ],
    reservedBindings: [{ id: "host", contexts: ["board", "outline"], chord }],
  };
  const before = structuredClone(input);
  const conflict = { contexts: ["board", "editor", "outline"], chord, actionIds: ["edit", "find", "move"] };
  const expected = {
    ...clean,
    ambiguous: [conflict],
    reservedCollisions: [{ ...conflict, reservedIds: ["host"] }],
  };
  assert.deepEqual(audit(input), expected);
  assert.deepEqual(input, before);
  assert.deepEqual(audit({ ...input, bindings: input.bindings.toReversed() }), expected);
});

test("viewer and editor can reuse a chord and share labels in the existing help model", () => {
  const inventories = { viewer: [help("find")], editor: [help("edit")] };
  assert.deepEqual(audit({
    inventories,
    bindings: [binding("find", ["viewer"]), binding("edit", ["editor"])],
  }), clean);
  const model = createAccessibleShortcutHelp({ inventories });
  assert.equal(model.open().focusedActionId, "find");
  assert.equal(model.setInventory("editor").focusedActionId, "edit");
});

test("physical codes, literal keys, case and different modifier sets stay distinct", () => {
  const inputs = [
    { code: "Enter", modifiers: [] },
    { key: "Enter", modifiers: [] },
    { key: "enter", modifiers: [] },
    { key: "Enter", modifiers: ["Meta"] },
  ];
  assert.deepEqual(audit({
    bindings: inputs.map((input, index) => binding(String(index), [], input)),
    reservedBindings: [{ id: "host", contexts: [], chord: { code: "Enter", modifiers: ["Meta"] } }],
  }), clean);
});

test("global reservations flag a lone action even without a help row or another action", () => {
  const input = { code: "KeyK", modifiers: ["Shift", "Alt", "Control"] };
  assert.deepEqual(audit({
    bindings: [binding("find", ["viewer"], input)],
    reservedBindings: [{ id: "host", contexts: [], chord: { code: "KeyK", modifiers: chord.modifiers } }],
  }), {
    ...clean,
    reservedCollisions: [{
      contexts: ["viewer"], chord: { code: "KeyK", modifiers: chord.modifiers },
      actionIds: ["find"], reservedIds: ["host"],
    }],
  });
});

test("help matches an active action by ID in its own inventory across all supplied combinations", () => {
  assert.deepEqual(audit({
    inventories: { viewer: [help("find"), help("absent"), help("hidden")], editor: [help("find")] },
    contextCombinations: [["viewer"], ["editor"], ["editor", "board"]],
    bindings: [binding("find", ["editor", "board"]), binding("hidden", ["dialog"])],
    reservedBindings: [{ id: "absent", contexts: [], chord }],
  }).unmatchedHelp, [
    { inventory: "viewer", actionId: "absent" },
    { inventory: "viewer", actionId: "find" },
    { inventory: "viewer", actionId: "hidden" },
  ]);
});

test("invalid chords fail even on inactive actions and host reservations", () => {
  for (const invalid of [
    null, "Alt+K", {}, { modifiers: [] }, { ...chord, code: "KeyK" },
    { ...chord, key: "" }, { code: "  ", modifiers: [] }, { ...chord, key: 1 },
    { key: "K" }, { ...chord, modifiers: "Shift" }, { ...chord, modifiers: ["Shfit"] },
    { ...chord, modifiers: ["Alt", "Alt"] }, { ...chord, modifiers: Array(1) },
    { ...chord, ctrl: true },
  ]) {
    assert.throws(() => audit({ bindings: [binding("bad", ["inactive"], invalid)] }), TypeError);
    assert.throws(() => audit({ reservedBindings: [{ id: "host", contexts: [], chord: invalid }] }), TypeError);
  }
});

test("rejects ambiguous inventories, missing or impossible contexts and invalid identities", () => {
  for (const contextCombinations of [[], [["board"]], [["viewer", "editor"]], [["viewer", ""]], ["viewer"]]) {
    assert.throws(() => audit({ contextCombinations }), TypeError);
  }
  assert.throws(() => audit({ inventories: { viewer: [help("find"), help("find")] } }), TypeError);
  assert.throws(() => audit({ bindings: [binding("", [])] }), TypeError);
  assert.throws(() => audit({ bindings: [binding("find", "board")] }), TypeError);
  assert.throws(() => audit({ bindings: [binding("find", ["editor "])] }), TypeError);
  assert.throws(() => audit({ bindings: [binding("find", ["editor", "viewer"])] }), TypeError);
  assert.throws(() => audit({ bindings: Array(100000) }), TypeError);
});
