import assert from "node:assert/strict";
import test from "node:test";

import { summarizeAccessibleSelection } from "./accessible-selection-summary.mjs";

const projection = ({ focusId = null, selectedIds = [], items } = {}) => ({
  state: { focusId, selectedIds, anchorId: null },
  selectedCount: selectedIds.length,
  items: items ?? [...new Set([...selectedIds, ...(focusId ? [focusId] : [])])]
    .map((id) => ({ id, visible: true, selected: selectedIds.includes(id) })),
});
const entry = (id, kind = "shape", editable = true, extra = {}) => ({
  id, kind, readable: true, editable, ...extra,
});

test("counts only visible projected selections and keeps outside focus separate", () => {
  const result = summarizeAccessibleSelection({
    selection: projection({ focusId: "focus", selectedIds: ["a"], items: [
      { id: "a", visible: true, selected: true },
      { id: "hidden", visible: false, selected: true },
      { id: "focus", visible: true, selected: false },
    ] }),
    inventory: [entry("a"), entry("hidden", "text"), entry("focus", "connector")],
  });
  assert.equal(result.summary, "1 item selected. 1 can be edited. Focus is on an unselected item.");
  assert.match(result.expanded, /1 shape/);
  assert.doesNotMatch(JSON.stringify(result), /hidden|focus|\"a\"/);
});

test("describes mixed kinds and editability without promising all items are editable", () => {
  const result = summarizeAccessibleSelection({
    selection: projection({ focusId: "x", selectedIds: ["x", "y", "z"] }),
    inventory: [entry("x", "note", true), entry("y", "connector", false), entry("z", "note", false)],
  });
  assert.equal(result.summary, "3 items selected. 1 can be edited; 2 cannot. Focus is on a selected item.");
  assert.match(result.expanded, /2 notes/);
  assert.match(result.expanded, /1 connector/);
  assert.match(result.expanded, /1 can be edited/);
  assert.match(result.expanded, /1 cannot/);
});

test("does not use display names or identifiers when names collide", () => {
  const result = summarizeAccessibleSelection({
    selection: projection({ selectedIds: ["private-1", "private-2"] }),
    inventory: [
      entry("private-1", "note", true, { displayName: "Same title" }),
      entry("private-2", "note", true, { displayName: "Same title" }),
    ],
  });
  assert.equal(result.summary, "2 items selected. 2 can be edited. No item is focused.");
  assert.doesNotMatch(JSON.stringify(result), /private-|Same title/);
});

test("coalesces identical metadata records without inflating counts", () => {
  const result = summarizeAccessibleSelection({
    selection: projection({ selectedIds: ["a"] }),
    inventory: [entry("a", "note", false), entry("a", "note", false)],
  });
  assert.equal(result.summary, "1 item selected. 1 cannot. No item is focused.");
  assert.equal(result.expanded, "1 note (1 cannot)");
  assert.equal(result.incomplete, false);
});

test("uses concise counts for large selections", () => {
  const ids = Array.from({ length: 1200 }, (_, i) => `item-${i}`);
  const result = summarizeAccessibleSelection({
    selection: projection({ selectedIds: ids }),
    inventory: ids.map((id) => entry(id, "shape", true)),
  });
  assert.match(result.summary, /^1200 items selected\./);
  assert.match(result.expanded, /^1200 shapes/);
});

test("flags missing and conflicting metadata without guessing or retaining stale labels", () => {
  const selection = projection({ selectedIds: ["a", "b", "c"] });
  const first = summarizeAccessibleSelection({
    selection,
    inventory: [entry("a", "note", true), entry("b", "shape", false), entry("c", "shape", true), entry("c", "note", false)],
  });
  assert.equal(first.summary, "3 items selected. 1 can be edited; 1 cannot; 1 has unknown details. Some item details are unavailable. No item is focused.");
  assert.match(first.expanded, /Details incomplete/);
  const revoked = summarizeAccessibleSelection({
    selection,
    inventory: [entry("a", "note", false), { id: "b", readable: false, kind: "private", editable: true }],
  });
  assert.doesNotMatch(revoked.summary, /note|shape|private|can be edited/);
  assert.match(revoked.summary, /3 items selected/);
  assert.match(revoked.summary, /unknown details/);
});

test("handles an empty selection and empty inventory", () => {
  const result = summarizeAccessibleSelection({ selection: projection(), inventory: [] });
  assert.equal(result.summary, "No items selected. No item is focused.");
  assert.equal(result.expanded, "");
  assert.equal(result.incomplete, false);
});

test("rejects malformed projections and duplicate projection identities", () => {
  assert.throws(() => summarizeAccessibleSelection({ selection: null, inventory: [] }), /selection/);
  for (const items of [
    [{ id: "a", visible: false, selected: false }, { id: "a", visible: true, selected: true }],
    [{ id: "a", visible: true, selected: true }, { id: "a", visible: false, selected: false }],
    [{ id: "a", visible: false, selected: false }, { id: "a", visible: false, selected: true }],
    [{ id: "a", visible: true, selected: true }, { id: "a", visible: true, selected: false }],
  ]) {
    assert.throws(() => summarizeAccessibleSelection({ selection: projection({ items }), inventory: [] }), /unique/);
  }
  assert.throws(() => summarizeAccessibleSelection({ selection: projection(), inventory: {} }), /inventory/);
});
