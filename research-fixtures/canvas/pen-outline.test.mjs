import assert from 'node:assert/strict';
import test from 'node:test';
import { buildPenOutline } from './pen-outline.mjs';

const copy = (value) => structuredClone(value);
const close = (actual, expected, tolerance = 1e-9) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} is not close to ${expected}`);

function bounds(vertices) {
  return {
    minX: Math.min(...vertices.map(({ x }) => x)),
    minY: Math.min(...vertices.map(({ y }) => y)),
    maxX: Math.max(...vertices.map(({ x }) => x)),
    maxY: Math.max(...vertices.map(({ y }) => y)),
  };
}

test('straight stroke forms a bounded outline with round end caps', () => {
  const outline = buildPenOutline([
    { x: 0, y: 0, radius: 2 },
    { x: 10, y: 0, radius: 2 },
  ]);
  const box = bounds(outline);
  close(box.minX, -2);
  close(box.maxX, 12);
  close(box.minY, -2);
  close(box.maxY, 2);
  assert.ok(outline.length <= 20);
});

test('single point and zero-length runs produce a sensible dot', () => {
  const dot = buildPenOutline([{ x: 3, y: -4, radius: 2 }]);
  assert.equal(dot.length, 16);
  close(bounds(dot).minX, 1);
  close(bounds(dot).maxX, 5);
  const repeated = buildPenOutline([
    { x: 3, y: -4, radius: 1 },
    { x: 3, y: -4, radius: 4 },
  ]);
  close(bounds(repeated).minX, -1);
  close(bounds(repeated).maxX, 7);
});

test('near-equal neighbours collapse before segment construction', () => {
  const cases = [
    [
      { x: 0, y: 0, radius: 2 },
      { x: 5e-13, y: 0, radius: 2 },
      { x: 10, y: 0, radius: 2 },
    ],
    [
      { x: 0, y: 0, radius: 2 },
      { x: 10, y: 0, radius: 2 },
      { x: 10 + 5e-13, y: 0, radius: 2 },
    ],
    [
      { x: 0, y: 0, radius: 2 },
      { x: 5e-13, y: 0, radius: 2 },
      { x: 5e-13, y: 10, radius: 2 },
    ],
  ];

  for (const points of cases) {
    const outline = buildPenOutline(points);
    assert.ok(outline.length > 0);
    assert.ok(outline.every(({ x, y }) => Number.isFinite(x) && Number.isFinite(y)));
  }
});

test('right-angle join stays within the capped miter distance', () => {
  const outline = buildPenOutline([
    { x: 0, y: 0, radius: 3 },
    { x: 10, y: 0, radius: 3 },
    { x: 10, y: 10, radius: 3 },
  ]);
  const cornerVertices = outline.filter(({ x, y }) => Math.hypot(x - 10, y) <= 6);
  assert.ok(cornerVertices.length > 0);
  assert.ok(cornerVertices.every(({ x, y }) => Math.hypot(x - 10, y) <= 6 + 1e-9));
  assert.ok(cornerVertices.some(({ x, y }) => Math.hypot(x - 13, y + 3) <= 1e-9));
  assert.ok(cornerVertices.some(({ x, y }) => Math.hypot(x - 7, y - 3) <= 1e-9));
  assert.ok(outline.every(({ x, y }) => Number.isFinite(x) && Number.isFinite(y)));
});

test('reversal and repeated positions do not create nonfinite or unbounded spikes', () => {
  const radius = 5;
  const outline = buildPenOutline([
    { x: 0, y: 0, radius },
    { x: 10, y: 0, radius: 1 },
    { x: 10, y: 0, radius },
    { x: 0, y: 0, radius },
  ]);
  assert.ok(outline.length < 40);
  assert.ok(outline.every(({ x, y }) => Number.isFinite(x) && Number.isFinite(y)));
  assert.ok(outline.every(({ x, y }) => Math.abs(x) <= 20 && Math.abs(y) <= 10));
});

test('translation moves every vertex by the same amount', () => {
  const points = [
    { x: -2, y: 1, radius: 1 },
    { x: 4, y: 3, radius: 2 },
    { x: 7, y: -1, radius: 0.5 },
  ];
  const shifted = points.map(({ x, y, radius }) => ({ x: x + 100, y: y - 40, radius }));
  const baseOutline = buildPenOutline(points);
  const movedOutline = buildPenOutline(shifted);
  assert.equal(baseOutline.length, movedOutline.length);
  for (let i = 0; i < baseOutline.length; i += 1) {
    close(movedOutline[i].x - baseOutline[i].x, 100);
    close(movedOutline[i].y - baseOutline[i].y, -40);
  }
});

test('sudden radius changes remain finite and within local radius bounds', () => {
  const outline = buildPenOutline([
    { x: 0, y: 0, radius: 0.25 },
    { x: 1, y: 0, radius: 25 },
    { x: 2, y: 0, radius: 0.5 },
  ]);
  assert.ok(outline.every(({ x, y }) => Number.isFinite(x) && Number.isFinite(y)));
  const box = bounds(outline);
  assert.ok(box.minY >= -25 - 1e-9 && box.maxY <= 25 + 1e-9);
});

test('invalid radii and malformed samples are rejected', () => {
  for (const radius of [-1, Infinity, NaN, 10_001]) {
    assert.throws(() => buildPenOutline([{ x: 0, y: 0, radius }]), RangeError);
  }
  assert.throws(() => buildPenOutline([{ x: Infinity, y: 0, radius: 1 }]), RangeError);
  assert.throws(() => buildPenOutline([]), TypeError);
});

test('point budget is enforced before outline generation', () => {
  const points = Array.from({ length: 2049 }, (_, x) => ({ x, y: 0, radius: 1 }));
  assert.throws(() => buildPenOutline(points), /point budget/);
});

test('input points and nested objects remain unchanged', () => {
  const points = [
    { x: 0, y: 0, radius: 1, metadata: { pressure: 0.2 } },
    { x: 0, y: 0, radius: 3, metadata: { pressure: 0.8 } },
    { x: 5, y: 2, radius: 2, metadata: { pressure: 0.5 } },
  ];
  const before = copy(points);
  buildPenOutline(points);
  assert.deepEqual(points, before);
});
