import assert from "node:assert/strict";
import { test } from "node:test";

import {
  createWindowedOutline, describeOutlineWindow, moveOutline, replaceOutline,
} from "../t7-keyboard-focus/windowed-outline.mjs";
import { auditOutlineListPositions } from "./outline-list-positions.mjs";

const item = (id, parentId = null) => ({ id, parentId, readable: true, visible: true });
const observation = (id, position, setSize, parentId = null) => ({ id, parentId, position, setSize });

function evidence(inventoryRows, observations, { start = 0, end = inventoryRows.length, generation = 0 } = {}) {
  const snapshot = { scope: "synthetic-outline", readAccess: true, generation };
  return {
    inventory: { ...snapshot, complete: true, rows: inventoryRows },
    capture: { ...snapshot, start, end, rows: observations },
  };
}

function flatWindow(state) {
  const view = describeOutlineWindow(state);
  const rows = view.positions.map(({ id, position }) => observation(id, position, view.total));
  return evidence(state.ids.map(id => item(id)), rows, { ...view, generation: state.sequence });
}

function compare(input, matched, findings = {}) {
  assert.deepEqual(auditOutlineListPositions(input), { status: "compared", matched, findings });
}

function unavailable(input, reason) {
  assert.deepEqual(auditOutlineListPositions(input), { status: "unavailable", reason });
}

test("first, next and distant windows use full ordinals even when an entire page restarts at one", () => {
  const ids = Array.from({ length: 1003 }, (_, index) => `object-${index}`);
  const first = createWindowedOutline({ sceneId: "scene", ids, capacity: 4 });
  const next = moveOutline(first, "next");
  const last = moveOutline(next, "last");
  assert.deepEqual([first.start, next.start, last.start], [0, 4, 999]);
  for (const state of [first, next, last]) compare(flatWindow(state), 4);

  const reset = flatWindow(last);
  reset.capture.rows.forEach((row, index) => { row.position = index + 1; });
  compare(reset, 4, { wrongPosition: 4, windowRelativePosition: 4 });
});

test("nested lists count earlier and later siblings independently of mounted parents and descendants", () => {
  const rows = [
    item("a"), item("a1", "a"), item("leaf", "a1"), item("a2", "a"), item("a3", "a"),
    item("b"), item("b1", "b"), item("b2", "b"), item("c"),
  ];
  const state = createWindowedOutline({
    sceneId: "scene", ids: rows.map(row => row.id), focusId: "b", capacity: 4,
  });
  const view = describeOutlineWindow(state);
  assert.deepEqual(view.ids, ["a2", "a3", "b", "b1"]);
  const observed = [
    observation("a2", 2, 3, "a"), observation("a3", 3, 3, "a"),
    observation("b", 2, 3), observation("b1", 1, 2, "b"),
  ];
  compare(evidence(rows, observed, view), 4);
  compare(evidence(rows, [
    observation("a2", 1, 2, "a"), observation("a3", 1, 2, "a"),
    observation("b", 1, 1), observation("b1", 1, 2, "b"),
  ], view), 4, { wrongPosition: 3, windowRelativePosition: 2, duplicatePosition: 1, wrongSetSize: 3 });
});

test("matches stable IDs and checks captured membership even when sibling numbers agree", () => {
  const rows = [item("a"), item("x", "a"), item("b"), item("y", "b")];
  const observed = [
    observation("x", 1, 1, "b"), observation("y", 1, 1, "b"),
    observation("a", 1, 2), observation("b", 2, 2),
  ];
  compare(evidence(rows, observed), 4, { wrongParent: 1, duplicatePosition: 1 });
  compare(evidence(rows, [
    { id: "x", position: 1, setSize: 1 }, observation("y", 1, 1, "absent"),
    observation("a", 1, 2), observation("b", 2, 2),
  ]), 4, { missingParent: 2 });
});

test("a permutation of valid ordinals still has to match the right siblings", () => {
  const rows = [item("group"), item("first", "group"), item("second", "group")];
  const observed = [observation("second", 1, 2, "group"), observation("first", 2, 2, "group")];
  const range = { start: 1, end: 3, generation: "filtered" };
  compare(evidence(rows, observed, range), 2, { wrongPosition: 2 });
  const incomplete = evidence(rows.slice(1), observed, { ...range, start: 0, end: 2 });
  incomplete.inventory.complete = false;
  unavailable(incomplete, "incomplete-inventory");
});

test("missing, repeated, out-of-window and unknown observations never cancel each other out", () => {
  const input = evidence([item("a"), item("b"), item("c")], [
    observation("b", 2, 3), observation("b", 2, 3),
    { id: "a", get position() { assert.fail("off-window"); } },
    { id: "other", get setSize() { assert.fail("unknown"); } },
  ], { start: 1, end: 3 });
  compare(input, 1, { missingRows: 1, duplicateRows: 1, duplicatePosition: 1, unexpectedRows: 2 });
});

test("insertion above focus and a filter change invalidate old ordinals and totals", () => {
  const initial = createWindowedOutline({
    sceneId: "scene", ids: ["a", "b", "c", "d", "e", "f"], capacity: 3, focusId: "d",
  });
  const inserted = replaceOutline(initial, { sceneId: "scene", ids: ["new", ...initial.ids], capacity: 3 });
  const filtered = replaceOutline(inserted, { sceneId: "scene", ids: ["a", "c", "d", "e"], capacity: 3 });
  for (const state of [initial, inserted, filtered]) {
    assert.equal(state.focusId, "d");
    compare(flatWindow(state), 3);
  }
  const afterInsert = flatWindow(inserted);
  const afterFilter = flatWindow(filtered);
  assert.deepEqual(afterFilter.capture.rows.map(row => row.id), ["c", "d", "e"]);
  afterFilter.capture.rows = afterInsert.capture.rows;
  compare(afterFilter, 3, { wrongPosition: 3, wrongSetSize: 3, oversizedSet: 3 });
  afterInsert.capture.rows = flatWindow(initial).capture.rows;
  compare(afterInsert, 3, { wrongPosition: 3, wrongSetSize: 3 });
});

test("hidden objects cannot contribute ordinals, set sizes or identity details", () => {
  const hidden = { visible: false, get id() { assert.fail("hidden identity"); } };
  const denied = { readable: false, get id() { assert.fail("unreadable identity"); } };
  const rows = [item("a"), hidden, denied, item("b")];
  const range = { start: 1, end: 2 };
  compare(evidence(rows, [observation("b", 2, 2)], range), 1);
  compare(evidence(rows, [observation("b", 4, 4)], range), 1, {
    wrongPosition: 1, wrongSetSize: 1, oversizedSet: 1,
  });
});

test("a complete empty result differs from missing observations and an incomplete inventory", () => {
  const state = createWindowedOutline({ sceneId: "scene", ids: ["a"], capacity: 2 });
  compare(flatWindow(replaceOutline(state, { sceneId: "scene", ids: [], capacity: 2 })), 0);
  compare(evidence([], [observation("unexpected", 1, 1)]), 0, { unexpectedRows: 1 });
  compare(evidence([item("a")], []), 0, { missingRows: 1 });
  for (const complete of [false, undefined, "true"]) {
    const input = evidence([], []);
    input.inventory.complete = complete;
    unavailable(input, "incomplete-inventory");
  }
});

test("missing semantics remain missing and invalid ordinals or sizes never coerce", () => {
  compare(evidence([item("a"), item("b")], [
    { id: "a", parentId: null }, observation("b", null, null),
  ]), 2, { missingPosition: 2, missingSetSize: 2 });
  for (const value of ["1", 0, -1, true, 1.5, Infinity, NaN, Number.MAX_SAFE_INTEGER + 1]) {
    compare(evidence([item("a")], [observation("a", value, value)]), 1, {
      wrongPosition: 1, wrongSetSize: 1,
    });
  }
});

test("denied access, mixed snapshots and incomplete evidence refuse both row collections before inspection", () => {
  function guarded(fields) {
    return { ...fields, get rows() { assert.fail("unavailable rows"); } };
  }
  const { inventory, capture } = evidence([], []);
  for (const side of ["inventory", "capture"]) {
    for (const [change, reason] of [
      [{ readAccess: false }, "access-unavailable"], [{ readAccess: "true" }, "access-unavailable"],
      [{ readAccess: undefined }, "access-unavailable"], [{ scope: "another-board" }, "mixed-snapshots"],
      [{ generation: 1 }, "mixed-snapshots"], [{ generation: "0" }, "mixed-snapshots"],
      [{ generation: undefined }, "mixed-snapshots"], [{ scope: " " }, "mixed-snapshots"],
    ]) {
      const pair = { inventory: guarded(inventory), capture: guarded(capture) };
      Object.assign(pair[side], change);
      unavailable(pair, reason);
    }
  }
  unavailable({ inventory: guarded({ ...inventory, complete: false }), capture: guarded(capture) },
    "incomplete-inventory");
});

test("one mismatched row invalidates the whole comparison including prior findings", () => {
  for (const side of ["inventory", "capture"]) {
    for (const change of [{ generation: "old-filter" }, { scope: "another-board" }]) {
      const input = evidence([item("a"), item("b")], [observation("a", 4, 9), observation("b", 2, 2)]);
      Object.assign(input[side].rows[1], change);
      unavailable(input, "mixed-snapshots");
    }
  }
});

for (const flag of ["visible", "readable"]) {
  test(`inventory rows with ${flag} set to false must still match the snapshot`, () => {
    function withExcludedRow(fields) {
      const rows = [item("a"), { ...item("b"), [flag]: false, ...fields }];
      return evidence(rows, [observation("a", 1, 1)], { end: 1, generation: 5 });
    }
    compare(withExcludedRow({ generation: 5 }), 1);
    unavailable(withExcludedRow({ generation: 4 }), "mixed-snapshots");
    unavailable(withExcludedRow({ scope: "another-board" }), "mixed-snapshots");
  });
}

test("unmounted ancestors must exist and ancestry must be unambiguous throughout the inventory", () => {
  for (const [rows, reason] of [
    [[item("child", "absent")], "missing-parent"],
    [[{ ...item("a"), visible: false }, item("child", "a")], "missing-parent"],
    [[item("a", "a")], "parent-cycle"],
    [[item("a", "b"), item("b", "a")], "parent-cycle"],
    [[item("a"), item("a")], "invalid-inventory"],
  ]) {
    unavailable(evidence([item("root"), ...rows], [observation("root", 1, 1)], { end: 1 }), reason);
  }
});

test("a deep outline with parents later in the inventory stays bounded at the row limit", () => {
  const rows = Array.from({ length: 10_000 }, (_, i) => item(String(i), i === 9999 ? null : String(i + 1)));
  const input = evidence(rows, [observation("0", 1, 1, "1")], { end: 1 });
  compare(input, 1);
  rows.at(-1).parentId = "0";
  unavailable(input, "parent-cycle");
});

test("malformed rows and ranges and excessive evidence never produce partial counts", () => {
  for (const input of [null, {}, { inventory: {} }]) unavailable(input, "access-unavailable");
  for (const row of [null, item(" "), item("a".repeat(129)), { ...item("x"), parentId: undefined },
    { ...item("x"), readable: 1 }, { ...item("x"), visible: undefined }]) {
    unavailable(evidence([row], []), "invalid-inventory");
  }
  for (const row of [null, [], { id: "" }]) {
    unavailable(evidence([item("a")], [row]), "invalid-capture");
  }
  for (const [start, end] of [[-1, 1], [0, 2], [1, 0], [0, 0.5], ["0", 1]]) {
    unavailable(evidence([item("a")], [], { start, end }), "invalid-range");
  }
  for (const side of ["inventory", "capture"]) {
    const input = evidence([], []);
    const oversized = new Array(10_001);
    Object.defineProperty(oversized, 0, { get() { assert.fail("oversized input"); } });
    for (const rows of [oversized, null, new Array(1)]) {
      input[side].rows = rows;
      unavailable(input, `invalid-${side}`);
    }
  }
});

test("results are aggregate only, repeatable and independent of label text, focus and markup", () => {
  const row = Object.freeze({
    ...item("sensitive-id"),
    get text() { assert.fail("object text"); },
    get label() { assert.fail("label"); },
    get focus() { assert.fail("focus"); },
  });
  const observed = Object.freeze({
    ...observation(row.id, 1, 99), get ariaLabel() { assert.fail("markup"); },
    get name() { assert.fail("captured name"); },
  });
  const input = evidence(Object.freeze([row]), Object.freeze([observed]));
  Object.freeze(input.inventory);
  Object.freeze(input.capture);
  for (let run = 0; run < 2; run++) compare(Object.freeze(input), 1, { wrongSetSize: 1, oversizedSet: 1 });
});
