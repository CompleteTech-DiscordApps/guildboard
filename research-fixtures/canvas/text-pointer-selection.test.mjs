import test from "node:test";
import assert from "node:assert/strict";
import { createTextPointerSelection } from "./text-pointer-selection.mjs";

const run = (start, end, xStart, xEnd) => ({ start, end, xStart, xEnd });
const point = (x, y) => ({ x, y });
const range = (selectionStart, selectionEnd, anchorLineIndex, focusLineIndex) =>
  ({ selectionStart, selectionEnd, anchorLineIndex, focusLineIndex });

function assertRotatedPoint(actual, x, y) {
  // A quarter turn leaves a small cosine residual in projected coordinates.
  assert.ok(Math.abs(actual.x - x) < 1e-12, `expected x near ${x}, got ${actual.x}`);
  assert.ok(Math.abs(actual.y - y) < 1e-12, `expected y near ${y}, got ${actual.y}`);
}

function fixture() {
  const text = "A😀e\u0301\n\nBC";
  return {
    draftIdentity: "label@1",
    layoutIdentity: "layout@1",
    draft: { text, ...range(7, 3, 3, 1) },
    metrics: {
      text,
      lines: [
        { start: 0, end: 3, top: 0, bottom: 10, runs: [run(0, 1, 0, 10), run(1, 3, 10, 30)] },
        { start: 3, end: 5, top: 12, bottom: 22, runs: [run(3, 5, 0, 12)] },
        { start: 6, end: 6, top: 24, bottom: 34, runs: [], emptyX: 4 },
        { start: 7, end: 9, top: 36, bottom: 46, runs: [run(7, 8, 0, 10), run(8, 9, 10, 20)] },
      ],
    },
    view: { zoom: 1, translateX: 0, translateY: 0, rotation: 0, originX: 0, originY: 0 },
  };
}

const sample = (type, point, contactId = "pen:1") => ({ type, point, contactId });
const down = (x, y) => sample("pointerdown", point(x, y));
const move = (x, y) => sample("pointermove", point(x, y));
const up = (x, y) => sample("pointerup", point(x, y));

test("the anchor keeps its wrap side while the focus crosses it and snaps to grapheme runs", () => {
  const current = fixture();
  const before = structuredClone(current);
  const session = createTextPointerSelection();
  const start = session.observe(down(0, 17), current);
  assert.equal(start.status, "active");
  assert.deepEqual(start.range, range(3, 3, 1, 1));

  // Neither the combining sequence nor the surrogate pair has an interior stop.
  assert.deepEqual(session.observe(move(7, 17), current).range, range(3, 5, 1, 1));
  const wrap = session.observe(move(30, 5), current);
  assert.deepEqual(wrap.range, range(3, 3, 1, 0));
  assert.deepEqual(wrap.geometry.anchor.start, point(0, 12));
  assert.deepEqual(wrap.geometry.focus.start, point(30, 0));
  assert.deepEqual(session.observe(move(19, 5), current).range, range(3, 1, 1, 0));
  const end = session.observe(up(20, 41), current);
  assert.equal(end.status, "completed");
  assert.deepEqual(end.range, range(3, 9, 1, 3));
  assert.deepEqual(current, before);
});

test("dragging through an empty line uses its supplied caret and continues backward", () => {
  const current = fixture();
  const session = createTextPointerSelection();
  session.observe(down(10, 41), current);
  const empty = session.observe(move(80, 29), current);
  assert.deepEqual(empty.range, range(8, 6, 3, 2));
  assert.deepEqual(empty.geometry.focus, {
    offset: 6, lineIndex: 2, start: point(4, 24), end: point(4, 34),
  });
  assert.deepEqual(session.observe(up(-5, 5), current).range, range(8, 0, 3, 0));
});

test("a press and release in an empty draft keeps both endpoints at the sole caret", () => {
  const current = fixture();
  current.draft = { text: "", selectionStart: 0, selectionEnd: 0 };
  current.metrics = { text: "", lines: [
    { start: 0, end: 0, top: 0, bottom: 10, runs: [], emptyX: 6 },
  ] };
  const session = createTextPointerSelection();
  session.observe(sample("pointerdown", point(40, 5), 0), current);
  const end = session.observe(sample("pointerup", point(-10, 5), 0), current);
  assert.equal(end.status, "completed");
  assert.deepEqual(end.range, range(0, 0, 0, 0));
  assert.deepEqual(end.geometry.anchor.start, point(6, 0));
  assert.deepEqual(end.geometry.focus.end, point(6, 10));
});

test("extension uses the existing directional anchor, including its soft-wrap affinity", () => {
  const current = fixture();
  const session = createTextPointerSelection();
  const extend = { ...down(10, 5), extend: true };
  assert.deepEqual(session.observe(extend, current).range, range(7, 1, 3, 0));
  assert.deepEqual(session.observe(up(10, 41), current).range, range(7, 8, 3, 3));

  current.draft = { text: current.draft.text, ...range(3, 5, 1, 1) };
  const next = session.observe({ ...extend, contactId: "pen:2" }, current);
  assert.deepEqual(next.range, range(3, 1, 1, 0));
});

test("a rotated drag reprojects both carets from fresh points and view coordinates", () => {
  const current = fixture();
  current.view = { zoom: 2, translateX: 7, translateY: -3, rotation: Math.PI / 2, originX: 10, originY: 5 };
  const session = createTextPointerSelection();
  const start = session.observe(down(34, 4), current);
  assert.deepEqual(start.range, range(1, 1, 0, 0));
  assertRotatedPoint(start.geometry.anchor.start, 44, 4);

  current.view = { ...current.view, zoom: 3, translateX: 2, translateY: 1 };
  const moved = session.observe(move(0, 24), current);
  assert.deepEqual(moved.range, range(1, 5, 0, 1));
  assertRotatedPoint(moved.geometry.anchor.start, 51, 18);
  assertRotatedPoint(moved.geometry.anchor.end, 21, 18);
  assertRotatedPoint(moved.geometry.focus.start, 15, 24);
  assertRotatedPoint(moved.geometry.focus.end, -15, 24);
});

for (const type of ["pointercancel", "lostpointercapture"]) {
  test(`${type} restores the detached original range once using the current view`, () => {
    const current = fixture();
    const session = createTextPointerSelection();
    const first = session.observe(down(10, 5), current);
    first.range.selectionStart = 99;
    first.geometry.anchor.start.x = 100;
    assert.deepEqual(first.geometry.focus.start, point(10, 0));
    const next = session.observe(move(0, 5), current);
    assert.deepEqual(next.range, range(1, 0, 0, 0));
    assert.deepEqual(next.geometry.anchor.start, point(10, 0));

    Object.assign(current.draft, next.range);
    current.view.zoom = 2;
    const restored = session.observe(sample(type), current);
    assert.equal(restored.status, "cancelled");
    assert.deepEqual(restored.range, range(7, 3, 3, 1));
    assert.deepEqual(restored.geometry.focus.start, point(0, 24));
    assert.deepEqual(session.observe(up(30, 5), current), { status: "ignored" });
    assert.deepEqual(session.observe(sample(type), current), { status: "ignored" });
  });
}

test("other contacts and stale completions cannot take over, end or cancel a drag", () => {
  const current = fixture();
  const session = createTextPointerSelection();
  const ignored = { status: "ignored" };
  assert.deepEqual(session.observe(move(0, 5), current), ignored);
  session.observe(down(10, 5), current);
  for (const type of ["pointerdown", "pointermove", "pointerup", "pointercancel", "lostpointercapture"]) {
    assert.deepEqual(session.observe(sample(type, undefined, "finger:2"), current), ignored);
  }
  assert.deepEqual(session.observe(down(20, 41), current), ignored);
  assert.deepEqual(session.observe(up(0, 17), current).range, range(1, 3, 0, 1));
  assert.deepEqual(session.observe(up(30, 5), current), ignored);

  session.observe(sample("pointerdown", point(20, 41), "pen:2"), current);
  assert.deepEqual(session.observe(up(0, 5), current), ignored);
  assert.deepEqual(session.observe(sample("lostpointercapture"), current), ignored);
  const end = session.observe(sample("pointerup", point(0, 5), "pen:2"), current);
  assert.deepEqual(end.range, range(9, 0, 3, 0));
});

test("draft or layout replacement discards the drag before any hit or restoration", () => {
  for (const replacement of [
    { draftIdentity: "label@2" },
    { layoutIdentity: "layout@2" },
    { draft: { text: "new", selectionStart: 1, selectionEnd: 2 } },
  ]) {
    for (const type of ["pointermove", "pointerup", "pointercancel", "lostpointercapture"]) {
      const session = createTextPointerSelection();
      const original = fixture();
      session.observe(down(0, 5), original);
      const current = { ...fixture(), ...replacement };
      const before = structuredClone(current);
      assert.deepEqual(session.observe(sample(type), current), { status: "discarded" });
      assert.deepEqual(current, before);
      assert.deepEqual(session.observe(up(30, 5), original), { status: "ignored" });
    }
  }
});

test("invalid starts never claim the contact and invalid hits leave the original anchor intact", () => {
  const session = createTextPointerSelection();
  const current = fixture();
  for (const key of ["draftIdentity", "layoutIdentity"]) {
    assert.throws(() => session.observe(down(0, 5), { ...current, [key]: null }), TypeError);
  }
  assert.throws(() => session.observe({ ...down(0, 5), contactId: undefined }, current), TypeError);
  assert.throws(() => session.observe({ ...down(0, 5), extend: 1 }, current), TypeError);
  assert.throws(() => session.observe(down(0, 5), {
    ...current, metrics: { ...current.metrics, text: "different" },
  }), TypeError);
  assert.throws(() => session.observe(down(0, 5), {
    ...current, draft: { text: current.draft.text, selectionStart: 2, selectionEnd: 3 },
  }), { code: "INVALID_CARET" });
  assert.throws(() => session.observe(down(0, 5), {
    ...current, draft: { ...current.draft, focusLineIndex: 3 },
  }), { code: "INVALID_CARET" });
  assert.throws(() => session.observe(down(NaN, 5), current), { code: "INVALID_POINT" });

  current.draft = { text: current.draft.text, selectionStart: 3, selectionEnd: 5 };
  const active = session.observe({ ...down(10, 41), extend: true }, current);
  assert.deepEqual(active.range, range(3, 8, 0, 3));
  assert.throws(() => session.observe(sample("unknown"), current), TypeError);
  assert.throws(() => session.observe(move(0, 5), { ...current, view: null }), { code: "INVALID_VIEW" });
  assert.throws(() => session.observe(up(0, Infinity), current), { code: "INVALID_POINT" });
  assert.deepEqual(session.observe(up(0, 5), current).range, range(3, 0, 0, 0));
});
