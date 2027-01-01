import assert from "node:assert/strict";
import test from "node:test";
import { auditShortcutInventory } from "./shortcut-inventory-conflicts.mjs";
import { auditShortcutLayoutCollisions } from "./shortcut-layout-collisions.mjs";

const key = (key, modifiers = []) => ({ key, modifiers });
const code = (code, modifiers = []) => ({ code, modifiers });
const sample = (key, code, modifiers = []) => ({ key, code, modifiers });
const action = (actionId, chord, contexts = []) => ({ actionId, chord, contexts });
const host = (id, chord, contexts = []) => ({ id, chord, contexts });
const clean = { ambiguous: [], reservedCollisions: [], aliases: [], unknown: [] };

function audit(options) {
  return auditShortcutLayoutCollisions({
    bindings: [], reservedBindings: [], contextCombinations: [["viewer"]], ...options,
  });
}

const straight = { id: "straight", samples: [sample("y", "KeyY"), sample("z", "KeyZ")] };
const swapped = { id: "swapped", samples: [sample("y", "KeyZ"), sample("z", "KeyY")] };

test("a key and a code compete only on the layout that pairs them", () => {
  const inventory = {
    bindings: [action("move", code("KeyZ")), action("find", key("y"))],
    reservedBindings: [],
    contextCombinations: [["viewer"]],
  };
  assert.deepEqual(auditShortcutInventory({ ...inventory, inventories: {} }).ambiguous, []);
  assert.deepEqual(audit({ ...inventory, layouts: [straight, swapped] }), {
    ...clean,
    ambiguous: [{
      layoutId: "swapped", sample: sample("y", "KeyZ"), contexts: ["viewer"],
      actionIds: ["find", "move"],
    }],
  });
});

test("shifted punctuation matches the literal key and the entire unordered modifier set", () => {
  const shifted = ["Control", "Shift"];
  const punctuation = sample("?", "Slash", shifted);
  const result = audit({
    layouts: [{ id: "marks", samples: [
      sample("?", "Slash", ["Shift", "Control"]), punctuation,
      sample("/", "Slash"), sample("?", "Other", ["Shift"]),
    ] }],
    bindings: [
      action("help", key("?", shifted)), action("palette", code("Slash", ["Shift", "Control"])),
      action("plain", code("Slash")), action("other", key("?", ["Shift"])),
    ],
    reservedBindings: [host("overlay", code("Slash", shifted))],
  });
  const conflict = { layoutId: "marks", sample: punctuation, contexts: ["viewer"] };
  assert.deepEqual(result, {
    ...clean,
    ambiguous: [{ ...conflict, actionIds: ["help", "palette"] }],
    reservedCollisions: [{ ...conflict, actionIds: ["help"], reservedIds: ["overlay"] }],
  });
});

test("many physical positions for a key stay separate and do not imply transitive matches", () => {
  const samples = [sample(" ", "Space"), sample(" ", "Other"), sample("x", "Other")];
  const result = audit({
    layouts: [{ id: "many", samples }],
    bindings: [action("one", code("Space")), action("two", code("Other")), action("three", key("x"))],
    reservedBindings: [host("wide", key(" "))],
  });
  const event = (index) => ({ layoutId: "many", sample: samples[index], contexts: ["viewer"] });
  assert.deepEqual(result, {
    ...clean,
    ambiguous: [{ ...event(2), actionIds: ["three", "two"] }],
    reservedCollisions: [
      { ...event(1), actionIds: ["two"], reservedIds: ["wide"] },
      { ...event(0), actionIds: ["one"], reservedIds: ["wide"] },
    ],
  });
});

test("the same action on both sides is an alias, even alongside an actual competitor", () => {
  const pair = sample("y", "KeyZ");
  const result = audit({
    layouts: [swapped],
    contextCombinations: [["viewer"], ["editor"]],
    bindings: [
      action("find", key("y")), action("find", code("KeyZ")), action("find", key("y")),
      action("open", code("KeyZ"), ["editor"]),
    ],
    reservedBindings: [host("find", key("y"), ["viewer"])],
  });
  const event = { layoutId: "swapped", sample: pair, actionIds: ["find"] };
  assert.deepEqual(result, {
    ...clean,
    ambiguous: [{ ...event, contexts: ["editor"], actionIds: ["find", "open"] }],
    aliases: [{ ...event, contexts: ["editor"] }, { ...event, contexts: ["viewer"] }],
    reservedCollisions: [{ ...event, contexts: ["viewer"], reservedIds: ["find"] }],
  });
});

test("only explicit simultaneous roles and focus contexts can overlap", () => {
  const options = {
    layouts: [swapped],
    bindings: [
      action("read", key("y"), ["viewer"]), action("edit", code("KeyZ"), ["editor", "board"]),
      action("locate", key("y"), ["outline"]),
    ],
    reservedBindings: [
      host("panel", key("y"), ["outline"]), host("menu", code("KeyZ"), ["dialog"]),
      host("hidden", key("z")), host("another", code("KeyY")),
    ],
    contextCombinations: [["viewer"], ["editor", "board"], ["editor", "outline"]],
  };
  assert.deepEqual(audit(options), clean);
  const contexts = ["board", "editor", "outline"];
  const event = { layoutId: "swapped", sample: sample("y", "KeyZ"), contexts };
  assert.deepEqual(audit({
    ...options, contextCombinations: [...options.contextCombinations, contexts, contexts.toReversed()],
  }), {
    ...clean,
    ambiguous: [{ ...event, actionIds: ["edit", "locate"] }],
    reservedCollisions: [{ ...event, actionIds: ["edit"], reservedIds: ["panel"] }],
  });
});

test("one reservation crossing in both directions is reported once for the event", () => {
  const input = {
    layouts: [swapped],
    bindings: [action("find", key("y")), action("find", code("KeyZ"))],
    reservedBindings: [host("menu", key("y")), host("menu", code("KeyZ")), host("menu", code("KeyZ"))],
  };
  const event = { layoutId: "swapped", sample: sample("y", "KeyZ"), contexts: ["viewer"], actionIds: ["find"] };
  assert.deepEqual(audit(input), {
    ...clean,
    aliases: [event],
    reservedCollisions: [{ ...event, reservedIds: ["menu"] }],
  });
});

test("key-only conflicts stay in the inventory audit when code bindings are inactive", () => {
  assert.deepEqual(audit({
    layouts: [swapped],
    bindings: [action("one", key("y")), action("two", key("y")), action("three", code("KeyZ"), ["editor"])],
    reservedBindings: [host("panel", key("y"))],
  }), clean);
});

test("no layout or incomplete evidence leaves active chords explicitly unknown", () => {
  const logical = action("read", key("y"), ["viewer"]);
  const physical = host("panel", code("KeyZ"));
  const options = {
    bindings: [logical, logical, action("inactive", key("i"), ["editor"])],
    reservedBindings: [physical],
  };
  const unknown = (layoutId) => [
    { layoutId, chord: code("KeyZ"), contexts: ["viewer"], actionIds: [], reservedIds: ["panel"] },
    { layoutId, chord: key("y"), contexts: ["viewer"], actionIds: ["read"], reservedIds: [] },
  ];
  assert.deepEqual(audit(options), { ...clean, unknown: unknown(null) });
  assert.deepEqual(audit({ ...options, layouts: [] }), { ...clean, unknown: unknown(null) });
  assert.deepEqual(audit({
    ...options, layouts: [{ id: "blank" }, { id: "empty", samples: [] }, straight],
  }), { ...clean, unknown: [...unknown("blank"), ...unknown("empty")] });
  assert.deepEqual(audit({
    ...options, layouts: [{ id: "partial", samples: [sample("Y", "KeyZ"), sample("y", "KeyY", ["Shift"])] }],
  }), { ...clean, unknown: [unknown("partial")[1]] });
});

test("dead, unidentified and composing samples supply no shortcut evidence", () => {
  for (const input of [
    sample("Dead", "Quote"), sample("Process", "KeyY"), sample("Unidentified", "KeyY"),
    sample("y", "Unidentified"), { ...sample("y", "KeyY"), isComposing: true },
  ]) {
    const result = audit({
      bindings: [action("letter", key(input.key)), action("position", code(input.code))],
      reservedBindings: [host("panel", key(input.key))],
      layouts: [{ id: "input", samples: [input] }],
    });
    const uncovered = { layoutId: "input", contexts: ["viewer"] };
    assert.deepEqual(result, {
      ...clean,
      unknown: [
        { ...uncovered, chord: code(input.code), actionIds: ["position"], reservedIds: [] },
        { ...uncovered, chord: key(input.key), actionIds: ["letter"], reservedIds: ["panel"] },
      ],
    });
  }
});

test("all diagnostics are stable under permutations and the audit leaves inputs intact", () => {
  const mods = ["Shift", "Alt"];
  const input = {
    layouts: ["b", "a"].map((id) => ({ id, samples: [sample("Y", "KeyZ", mods), sample("z", "KeyY")] })),
    contextCombinations: [["viewer", "board"], ["editor", "board"]],
    bindings: [
      action("zoom", key("Y", mods)), action("zoom", code("KeyZ", mods)), action("board", key("Y", mods)),
      action("other", code("KeyY")), action("find", key("z")), action("miss", key("x", mods), ["board", "viewer"]),
    ],
    reservedBindings: [
      host("second", code("KeyZ", mods)), host("first", code("KeyZ", mods)), host("unseen", code("KeyX")),
    ],
  };
  const copy = structuredClone(input);
  const expected = audit(input);
  assert.deepEqual(input, copy);
  for (const entries of Object.values(expected)) assert.ok(entries.length > 1);
  const reverseModifiers = (value) => ({ ...value, modifiers: value.modifiers.toReversed() });
  const reverseBinding = (row) => ({
    ...row, chord: reverseModifiers(row.chord), contexts: row.contexts.toReversed(),
  });
  const actual = audit({
    bindings: input.bindings.map(reverseBinding).reverse(),
    reservedBindings: input.reservedBindings.map(reverseBinding).reverse(),
    contextCombinations: input.contextCombinations.map((values) => values.toReversed()).reverse(),
    layouts: input.layouts.map(({ id, samples }) => ({
      id, samples: samples.map(reverseModifiers).reverse(),
    })).reverse(),
  });
  assert.equal(JSON.stringify(actual), JSON.stringify(expected));
});

test("layout and sample bounds include duplicates and ignored input across layouts", () => {
  const samples = Array(16).fill(sample("Dead", "Quote"));
  const layouts = Array.from({ length: 16 }, (_, index) => ({ id: String(index), samples }));
  assert.deepEqual(audit({ layouts }), clean);
  assert.throws(() => audit({ layouts: [...layouts, { id: "extra" }] }), TypeError);
  layouts[0].samples = [...samples, sample("y", "KeyZ")];
  assert.throws(() => audit({ layouts }), TypeError);
});

test("invalid layouts fail even without bindings", () => {
  for (const layouts of [
    null, {}, Array(17), [null], [{ id: "" }], [{ id: " padded" }], [{ id: "x".repeat(129) }],
    [straight, straight], [{ id: "a", samples: null }], [{ id: "a", samples: Array(257) }],
  ]) assert.throws(() => audit({ layouts }), TypeError);
});

test("each sample needs both literal values, exact modifiers and a valid composition flag", () => {
  const valid = sample("y", "KeyZ");
  for (const entry of [
    undefined, {}, { key: "y", modifiers: [] }, { code: "KeyZ", modifiers: [] }, { key: "y", code: "KeyZ" },
    sample("", "KeyZ"), sample("a b", "KeyZ"), sample(" ", " "), sample("x".repeat(129), "KeyZ"),
    sample("y", "KeyZ", "Shift"), sample("y", "KeyZ", ["Alt", "Alt"]), sample("y", "KeyZ", ["Ctrl"]),
    sample("y", "KeyZ", Array(1)), sample("y", "KeyZ", Array(5)),
    { ...valid, isComposing: 1 }, { ...valid, shiftKey: true },
    { ...valid, isComposing: true, code: "" },
  ]) assert.throws(() => audit({ layouts: [{ id: "bad", samples: [entry] }] }), TypeError);
});

test("inventory checks apply to inactive and unmapped bindings and impossible combinations", () => {
  for (const options of [
    { bindings: [action("bad", { ...key("x"), code: "KeyX" }, ["inactive"])] },
    { reservedBindings: [host("bad", key("x", ["Alt", "Alt"]))] },
    { bindings: [action("bad", key("x"), ["editor", "viewer"])] },
    { contextCombinations: [] }, { contextCombinations: [["editor", "viewer"]] },
    { contextCombinations: [["board"]] }, { bindings: Array(257) }, { reservedBindings: Array(257) },
  ]) assert.throws(() => audit(options), TypeError);
});
