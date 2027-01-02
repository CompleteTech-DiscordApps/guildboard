import assert from 'node:assert/strict';
import test from 'node:test';
import { calculateNoteHighlights } from './note-highlight.mjs';

const note = (overrides = {}) => ({ x: 10, y: 20, width: 100, height: 60, angle: Math.PI / 6, ...overrides });
const insets = (overrides = {}) => ({ left: 10, right: 10, top: 10, bottom: 10, ...overrides });
const measuredText = { width: 60, height: 30 };
const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-8, `${actual} != ${expected}`);
const closePoint = (actual, expected) => {
  close(actual.x, expected.x);
  close(actual.y, expected.y);
};

function independentlyRotate(point, source) {
  const center = { x: source.x + source.width / 2, y: source.y + source.height / 2 };
  const dx = point.x - center.x;
  const dy = point.y - center.y;
  return {
    x: center.x + Math.cos(source.angle) * dx - Math.sin(source.angle) * dy,
    y: center.y + Math.sin(source.angle) * dx + Math.cos(source.angle) * dy,
  };
}

function pointInsideConvexPolygon(point, polygon) {
  const signs = polygon.map((corner, index) => {
    const next = polygon[(index + 1) % polygon.length];
    return (next.x - corner.x) * (point.y - corner.y) - (next.y - corner.y) * (point.x - corner.x);
  });
  return signs.every((value) => value >= -1e-8) || signs.every((value) => value <= 1e-8);
}

function assertCornersInsideTransformedNote(result, source) {
  const noteBounds = [
    { x: source.x, y: source.y },
    { x: source.x + source.width, y: source.y },
    { x: source.x + source.width, y: source.y + source.height },
    { x: source.x, y: source.y + source.height },
  ].map((point) => independentlyRotate(point, source));
  for (const polygon of result.polygons) {
    assert.equal(polygon.length, 4);
    for (const corner of polygon) assert.equal(pointInsideConvexPolygon(corner, noteBounds), true);
  }
}

const run = (logicalStart, logicalEnd, overrides = {}) => ({
  logicalStart,
  logicalEnd,
  x: 0,
  y: 0,
  width: 30,
  height: 10,
  carets: Array.from({ length: logicalEnd - logicalStart + 1 }, (_, index) => ({ offset: logicalStart + index, x: index * 10 })),
  ...overrides,
});

test('splits multiline and visually disjoint runs and normalizes reversed selection', () => {
  const source = note();
  const runs = [run(0, 3), run(3, 5, { x: 48, y: 20, width: 20, carets: [
    { offset: 3, x: 0 }, { offset: 4, x: 10 }, { offset: 5, x: 20 },
  ] })];
  const forward = calculateNoteHighlights({ note: source, insets: insets(), measuredText, runs, selection: { start: 1, end: 4 } });
  const reversed = calculateNoteHighlights({ note: source, insets: insets(), measuredText, runs, selection: { start: 4, end: 1 } });
  assert.equal(forward.supported, true);
  assert.equal(forward.polygons.length, 2);
  assert.deepEqual(reversed, forward);
  assertCornersInsideTransformedNote(forward, source);
});

test('uses visual caret positions for right-to-left runs', () => {
  const source = note();
  const rtl = run(10, 13, { carets: [
    { offset: 10, x: 30 }, { offset: 11, x: 20 }, { offset: 12, x: 10 }, { offset: 13, x: 0 },
  ] });
  const result = calculateNoteHighlights({ note: source, insets: insets(), measuredText, runs: [rtl], selection: { start: 10, end: 12 } });
  assert.equal(result.supported, true);
  assert.equal(result.polygons.length, 1);
  closePoint(result.polygons[0][0], independentlyRotate({ x: 30, y: 30 }, source));
  closePoint(result.polygons[0][1], independentlyRotate({ x: 50, y: 30 }, source));
  assertCornersInsideTransformedNote(result, source);
});

test('measures caret x from the run origin after applying the anchor-relative run offset', () => {
  const source = note();
  const offsetRun = run(0, 3, { x: 10 });
  const result = calculateNoteHighlights({
    note: source,
    insets: insets(),
    measuredText,
    runs: [offsetRun],
    selection: { start: 0, end: 3 },
  });
  assert.equal(result.supported, true);
  assert.equal(result.polygons.length, 1);
  closePoint(result.polygons[0][0], independentlyRotate({ x: 30, y: 30 }, source));
  closePoint(result.polygons[0][1], independentlyRotate({ x: 60, y: 30 }, source));
});

test('leaves blank logical lines empty while highlighting runs on either side', () => {
  const source = note();
  const result = calculateNoteHighlights({
    note: source,
    insets: insets(),
    measuredText,
    runs: [run(0, 2), run(3, 5, { y: 20 })],
    selection: { start: 1, end: 4 },
  });
  assert.equal(result.supported, true);
  assert.equal(result.polygons.length, 2);
  assertCornersInsideTransformedNote(result, source);
});

test('clips visual runs to the measured note text rectangle before rotation', () => {
  const source = note({ angle: Math.PI / 3 });
  const clippedRun = run(0, 3, { x: -15, y: -5, width: 30, height: 20 });
  const result = calculateNoteHighlights({ note: source, insets: insets(), measuredText, runs: [clippedRun], selection: { start: 0, end: 3 } });
  assert.equal(result.supported, true);
  assert.equal(result.polygons.length, 1);
  const expected = [
    { x: 20, y: 30 }, { x: 35, y: 30 }, { x: 35, y: 45 }, { x: 20, y: 45 },
  ].map((point) => independentlyRotate(point, source));
  result.polygons[0].forEach((point, index) => closePoint(point, expected[index]));
  assertCornersInsideTransformedNote(result, source);
});

test('returns an empty detached polygon list for an empty selection', () => {
  const result = calculateNoteHighlights({ note: note(), insets: insets(), measuredText, runs: [run(0, 3)], selection: { start: 2, end: 2 } });
  assert.deepEqual(result, { supported: true, polygons: [] });
});

test('refuses inconsistent run ranges, missing carets and invalid measurements', () => {
  const base = { note: note(), insets: insets(), measuredText, selection: { start: 1, end: 2 } };
  assert.deepEqual(calculateNoteHighlights({ ...base, runs: [run(0, 3, { carets: [
    { offset: 0, x: 0 }, { offset: 3, x: 30 },
  ] })] }), { supported: false, reason: 'missing-selection-caret' });
  assert.deepEqual(calculateNoteHighlights({ ...base, runs: [run(0, 3), run(2, 4)] }),
    { supported: false, reason: 'overlapping-logical-ranges' });
  assert.deepEqual(calculateNoteHighlights({ ...base, runs: [run(0, 3, { carets: [
    { offset: 0, x: 0 }, { offset: 1, x: 8 }, { offset: 1, x: 9 }, { offset: 3, x: 30 },
  ] })] }), { supported: false, reason: 'invalid-visual-run' });
  assert.deepEqual(calculateNoteHighlights({ ...base, measuredText: { width: Infinity, height: 10 }, runs: [] }),
    { supported: false, reason: 'invalid-text-measurement' });
});

test('does not return references to caller run geometry or caret points', () => {
  const source = note();
  const sourceRun = run(0, 3);
  const result = calculateNoteHighlights({ note: source, insets: insets(), measuredText, runs: [sourceRun], selection: { start: 0, end: 3 } });
  const original = structuredClone(result.polygons);
  result.polygons[0][0].x += 100;
  assert.deepEqual(sourceRun, run(0, 3));
  assert.notDeepEqual(result.polygons, original);
  assertCornersInsideTransformedNote({ polygons: original }, source);
});
