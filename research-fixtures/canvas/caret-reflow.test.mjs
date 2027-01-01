import test from "node:test";
import assert from "node:assert/strict";
import { reflowSelection } from "./caret-reflow.mjs";
import { createTextPointerSelection } from "./text-pointer-selection.mjs";

const text = "A😀e\u0301Z\n\nB";
const range = (selectionStart, selectionEnd, anchorLineIndex, focusLineIndex) =>
  ({ selectionStart, selectionEnd, anchorLineIndex, focusLineIndex });

function line(top, offsets, xs) {
  return {
    top, bottom: top + 10,
    start: offsets[0], end: offsets.at(-1),
    runs: offsets.slice(1).map((end, i) => ({
      start: offsets[i], end, xStart: xs[i], xEnd: xs[i + 1],
    })),
    ...(offsets.length === 1 ? { emptyX: xs[0] } : {}),
  };
}

function layout(lines, selection) {
  return {
    draftIdentity: "note@1",
    draft: { text, ...selection },
    metrics: { text, lines },
    view: { zoom: 1, translateX: 0, translateY: 0, rotation: 0, originX: 0, originY: 0 },
  };
}

function wide(selection) {
  return layout([
    line(0, [0, 1, 3, 5, 6], [0, 10, 30, 42, 50]),
    line(12, [7], [4]),
    line(24, [8, 9], [0, 8]),
  ], selection);
}

function narrow(selection) {
  return layout([
    line(0, [0, 1, 3], [0, 8, 24]),
    line(12, [3, 5, 6], [0, 11, 18]),
    line(24, [7], [6]),
    line(36, [8, 9], [0, 7]),
  ], selection);
}

test("both sides of a disappearing wrap land at the same interior caret", () => {
  for (const side of [0, 1]) {
    const previous = narrow(range(3, 3, side, side));
    const next = wide();
    const before = structuredClone([previous, next]);
    const result = reflowSelection(previous, next);
    const segment = { offset: 3, lineIndex: 0, start: { x: 30, y: 0 }, end: { x: 30, y: 10 } };
    assert.deepEqual(result, {
      status: "reflowed", range: range(3, 3, 0, 0), geometry: { anchor: segment, focus: segment },
    });
    assert.deepEqual([previous, next], before);
  }
});

test("a newly shared offset uses the first stop for both ends of a caret", () => {
  const previous = wide({ selectionStart: 3, selectionEnd: 3 });
  const { draftIdentity, metrics, view } = narrow();
  const result = reflowSelection(previous, { draftIdentity, metrics, view });
  assert.deepEqual(result.range, range(3, 3, 0, 0));
  assert.deepEqual(result.geometry.anchor.start, { x: 24, y: 0 });
  assert.deepEqual(result.geometry.focus, result.geometry.anchor);
});

test("an empty visual line at a wrap does not collapse two distinct stops", () => {
  const previous = layout([
    line(0, [0, 1, 3], [0, 8, 24]),
    line(12, [3], [2]),
    line(24, [3, 5, 6], [0, 11, 18]),
    line(36, [7], [6]),
    line(48, [8, 9], [0, 7]),
  ], range(3, 3, 1, 2));
  const next = structuredClone(previous);
  next.metrics.lines[1].emptyX = 5;
  const result = reflowSelection(previous, next);
  assert.deepEqual(result.range, range(3, 3, 1, 2));
  assert.deepEqual(result.geometry.anchor.start, { x: 5, y: 12 });
  assert.deepEqual(result.geometry.focus.start, { x: 0, y: 24 });
  const split = reflowSelection(narrow(range(3, 3, 0, 1)), next);
  assert.deepEqual(split.range, range(3, 3, 0, 2));
});

test("a pointer range retains opposite sides of the same wrap when line numbers change", () => {
  const previous = narrow(range(0, 0, 0, 0));
  previous.layoutIdentity = "first";
  const drag = createTextPointerSelection();
  drag.observe({ type: "pointerdown", contactId: 1, point: { x: 0, y: 17 } }, previous);
  const end = drag.observe({ type: "pointerup", contactId: 1, point: { x: 24, y: 5 } }, previous);
  assert.deepEqual(end.range, range(3, 3, 1, 0));
  Object.assign(previous.draft, end.range);

  const next = layout([
    line(0, [0, 1], [0, 12]),
    line(12, [1, 3], [0, 23]),
    line(24, [3, 5, 6], [0, 15, 22]),
    line(36, [7], [4]),
    line(48, [8, 9], [0, 8]),
  ]);
  const result = reflowSelection(previous, next);
  assert.deepEqual(result.range, range(3, 3, 2, 1));
  assert.deepEqual(result.geometry.anchor.start, { x: 0, y: 24 });
  assert.deepEqual(result.geometry.focus.start, { x: 23, y: 12 });
});

test("a reversed selection keeps the empty hard line and the end of a combining run", () => {
  const previous = wide(range(7, 5, 1, 0));
  const next = narrow();
  previous.draftIdentity = next.draftIdentity = 0;
  const result = reflowSelection(previous, next);
  assert.deepEqual(result.range, range(7, 5, 2, 1));
  assert.deepEqual(result.geometry.anchor, {
    offset: 7, lineIndex: 2, start: { x: 6, y: 24 }, end: { x: 6, y: 34 },
  });
  assert.deepEqual(result.geometry.focus.start, { x: 11, y: 12 });
});

test("both endpoints use the new metrics, zoom, translation and rotation", () => {
  const previous = wide(range(1, 5, 0, 0));
  const next = narrow();
  next.view = { zoom: 2, translateX: 7, translateY: -3, rotation: Math.PI / 2, originX: 10, originY: 5 };
  const { range: moved, geometry } = reflowSelection(previous, next);
  assert.deepEqual(moved, range(1, 5, 0, 1));
  function near(point, x, y) {
    assert.ok(Math.abs(point.x - x) < 1e-12);
    assert.ok(Math.abs(point.y - y) < 1e-12);
  }
  near(geometry.anchor.start, 44, 0);
  near(geometry.anchor.end, 24, 0);
  near(geometry.focus.start, 20, 6);
  near(geometry.focus.end, 0, 6);
});

test("a missing stop is ambiguous and never yields a partial or snapped range", () => {
  for (const [start, end, missing] of [
    [4, 5, ["anchor"]], [1, 4, ["focus"]], [4, 4, ["anchor", "focus"]],
  ]) {
    const previous = wide(range(start, end, 0, 0));
    // These supplied runs used to offer a stop inside e + combining acute.
    previous.metrics.lines[0] = line(0, [0, 1, 3, 4, 5, 6], [0, 10, 30, 38, 42, 50]);
    const next = narrow();
    const before = structuredClone([previous, next]);
    assert.deepEqual(reflowSelection(previous, next), { status: "ambiguous", missing });
    assert.deepEqual([previous, next], before);
  }
});

test("stale draft or layout text and replacement identities discard the entire selection", () => {
  for (const field of ["draft", "metrics"]) {
    for (const side of [0, 1]) {
      const inputs = [wide(range(1, 5, 0, 0)), narrow()];
      inputs[side][field].text = text.replace("A", "B");
      const before = structuredClone(inputs);
      assert.deepEqual(reflowSelection(...inputs), { status: "discarded", reason: "STALE_TEXT" });
      assert.deepEqual(inputs, before);
    }
  }
  const previous = wide(range(1, 5, 0, 0));
  const next = narrow();
  previous.draftIdentity = 1;
  next.draftIdentity = "1";
  const before = structuredClone([previous, next]);
  assert.deepEqual(reflowSelection(previous, next), { status: "discarded", reason: "DRAFT_MISMATCH" });
  assert.deepEqual([previous, next], before);
});

test("equal but invalid draft identities are rejected", () => {
  for (const id of [undefined, null, "", -1, 1.5, {}, Number.MAX_SAFE_INTEGER + 1]) {
    const previous = wide(range(1, 5, 0, 0));
    const next = narrow();
    previous.draftIdentity = next.draftIdentity = id;
    assert.throws(() => reflowSelection(previous, next), TypeError);
  }
});

test("invalid source carets and malformed layouts or views stay validation errors", () => {
  for (const selection of [range(2, 5, 0, 0), range(1, 4, 0, 0), range(1, 5, 0, 1)]) {
    assert.throws(() => reflowSelection(wide(selection), narrow()), { code: "INVALID_CARET" });
  }
  for (const side of [0, 1]) {
    const inputs = [wide(range(1, 5, 0, 0)), narrow()];
    inputs[side].view.zoom = 0;
    assert.throws(() => reflowSelection(...inputs), { code: "INVALID_VIEW" });
    inputs[side].view.zoom = 1;
    inputs[side].metrics.lines[0].runs[1].xStart = 1;
    assert.throws(() => reflowSelection(...inputs), { code: "UNSUPPORTED_VISUAL_ORDER" });
  }
});
