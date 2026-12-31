import assert from "node:assert/strict";
import { test } from "node:test";

import { compareAccessibleLabelConsistency } from "./accessible-label-consistency.mjs";

const observed = (id, computedName) => ({ id, computedName });
const statuses = (result, id) => result.find((item) => item.id === id).views;

test("matches labels by stable identity in compact and expanded views", () => {
  const result = compareAccessibleLabelConsistency({
    controls: [
      { id: "left-copy", visibleText: "Open" },
      { id: "right-copy", visibleText: "Open" },
    ],
    captures: [
      { view: "compact", controls: [observed("left-copy", "Open"), observed("right-copy", "Open")] },
      { view: "expanded", controls: [observed("right-copy", "Open"), observed("left-copy", "Open")] },
    ],
  });

  assert.deepEqual(statuses(result, "left-copy"), {
    compact: { status: "match", normalizedVisibleText: "Open", normalizedComputedName: "Open" },
    expanded: { status: "match", normalizedVisibleText: "Open", normalizedComputedName: "Open" },
  });
  assert.deepEqual(statuses(result, "right-copy").expanded, {
    status: "match", normalizedVisibleText: "Open", normalizedComputedName: "Open",
  });
});

test("collapses whitespace and canonical Unicode while preserving case and meaningful symbols", () => {
  const result = compareAccessibleLabelConsistency({
    controls: [
      { id: "spacing", visibleText: "  Save\tboard\nnow  " },
      { id: "unicode", visibleText: "Cafe\u0301 ✓" },
      { id: "case", visibleText: "Save" },
      { id: "symbol", visibleText: "Zoom +" },
    ],
    captures: [{ view: "compact", controls: [
      observed("spacing", "Save board now"),
      observed("unicode", "Café ✓"),
      observed("case", "save"),
      observed("symbol", "Zoom"),
    ] }],
  });

  assert.equal(statuses(result, "spacing").compact.status, "match");
  assert.equal(statuses(result, "unicode").compact.status, "match");
  assert.equal(statuses(result, "case").compact.status, "mismatch");
  assert.equal(statuses(result, "symbol").compact.status, "mismatch");
  assert.equal(statuses(result, "symbol").compact.normalizedVisibleText, "Zoom +");
});

test("flags added context and reordered words as clear mismatches", () => {
  const result = compareAccessibleLabelConsistency({
    controls: [
      { id: "context", visibleText: "Save" },
      { id: "order", visibleText: "Move object left" },
    ],
    captures: [{ view: "expanded", controls: [
      observed("context", "Save board"),
      observed("order", "Move left object"),
    ] }],
  });

  assert.equal(statuses(result, "context").expanded.status, "mismatch");
  assert.equal(statuses(result, "order").expanded.status, "mismatch");
});

test("keeps mixed-direction strings and punctuation intact during comparison", () => {
  const visibleText = "مشاركة 12! — שלום";
  const result = compareAccessibleLabelConsistency({
    controls: [{ id: "bidi", visibleText }],
    captures: [{ view: "compact", controls: [observed("bidi", visibleText)] }],
  });

  assert.deepEqual(statuses(result, "bidi").compact, {
    status: "match", normalizedVisibleText: visibleText, normalizedComputedName: visibleText,
  });
});

test("separates missing captures, empty names, icon-only manual review, and role-change absence", () => {
  const result = compareAccessibleLabelConsistency({
    controls: [
      { id: "gone-from-capture", visibleText: "Settings" },
      { id: "no-name", visibleText: "Settings" },
      { id: "icon", visibleText: "", iconOnly: true },
      { id: "moderate", visibleText: "Moderate" },
    ],
    captures: [
      { view: "compact", controls: [
        observed("no-name", "   "),
        observed("icon", "Open settings"),
        observed("moderate", "Moderate"),
      ] },
      { view: "expanded", controls: [
        observed("gone-from-capture", "Settings"),
        observed("no-name", "Settings"),
        observed("icon", "Open settings"),
        { id: "moderate", present: false },
      ] },
    ],
  });

  assert.equal(statuses(result, "gone-from-capture").compact.status, "missing-observation");
  assert.equal(statuses(result, "gone-from-capture").expanded.status, "match");
  assert.equal(statuses(result, "no-name").compact.status, "missing-observation");
  assert.equal(statuses(result, "icon").compact.status, "manual-review");
  assert.equal(statuses(result, "moderate").compact.status, "match");
  assert.equal(statuses(result, "moderate").expanded.status, "absent-control");
});

test("rejects malformed and ambiguous control identity input", () => {
  assert.throws(() => compareAccessibleLabelConsistency({ controls: {}, captures: [] }), /array/);
  assert.throws(() => compareAccessibleLabelConsistency({ controls: [{ id: "x", visibleText: "X" }, { id: "x", visibleText: "Y" }], captures: [] }), /unique/);
  assert.throws(() => compareAccessibleLabelConsistency({ controls: [{ id: "x", visibleText: "X" }], captures: [{ view: "small", controls: [] }] }), /compact or expanded/);
  assert.throws(() => compareAccessibleLabelConsistency({ controls: [{ id: "x", visibleText: "X" }], captures: [{ view: "compact", controls: [observed("unknown", "X")] }] }), /Unknown captured control ID/);
  assert.throws(() => compareAccessibleLabelConsistency({ controls: [{ id: "x", visibleText: "X" }], captures: [{ view: "compact", controls: [{ id: "x" }] }] }), /computedName/);
});
