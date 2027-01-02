import assert from 'node:assert/strict';
import test from 'node:test';
import { selectionEnclosure } from './selection-enclosure.mjs';

const group = (id, ...points) => ({ id, points: points.map(([x, y]) => ({ x, y })) });
const cloud = (points) => [group('a', ...points)];
const close = (actual, expected, tolerance = 1e-8) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} != ${expected}`);
const area = ({ width, height }) => width * height;

test('empty, singleton, and collinear selections have explicit enclosure forms', () => {
  assert.equal(selectionEnclosure([]), null);
  assert.deepEqual(selectionEnclosure(cloud([[3, -2]])), {
    corners: [{ x: 3, y: -2 }, { x: 3, y: -2 }, { x: 3, y: -2 }, { x: 3, y: -2 }],
    center: { x: 3, y: -2 }, width: 0, height: 0, angle: 0,
  });
  const line = selectionEnclosure(cloud([[-2, -1], [1, 1], [4, 3], [1, 1]]));
  close(line.width, Math.sqrt(52));
  assert.equal(line.height, 0);
  close(line.angle, Math.atan2(4, 6));
  for (const p of [[-2, -1], [1, 1], [4, 3]]) assert.ok(contains(line, p));
});

test('repeated points and selection group order do not affect a tight enclosure', () => {
  const first = [group('b', [0, 0], [4, 0]), group('a', [4, 3], [0, 3], [0, 0])];
  const second = [group('a', [0, 3], [4, 3], [0, 0]), group('b', [0, 0], [4, 0])];
  assert.deepEqual(selectionEnclosure(first), selectionEnclosure(second));
  const result = selectionEnclosure(first);
  assert.deepEqual([result.width, result.height, result.angle], [4, 3, 0]);
  for (const p of [[0, 0], [4, 0], [4, 3], [0, 3]]) assert.ok(contains(result, p));
});

test('rotated rectangle returns its edge axes and corners', () => {
  const angle = Math.PI / 6;
  const rotate = (x, y) => [10 + x * Math.cos(angle) - y * Math.sin(angle), -7 + x * Math.sin(angle) + y * Math.cos(angle)];
  const points = [[0, 0], [8, 0], [8, 2], [0, 2]].map(([x, y]) => rotate(x, y));
  const result = selectionEnclosure(cloud(points));
  close(result.width, 8);
  close(result.height, 2);
  close(result.angle, angle);
  assert.equal(result.corners.length, 4);
  for (const p of points) assert.ok(contains(result, p));
});

test('symmetric ties choose the smallest canonical axis angle independent of input order', () => {
  const square = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
  const forward = selectionEnclosure(cloud(square));
  const reverse = selectionEnclosure(cloud([...square].reverse()));
  assert.deepEqual(forward, reverse);
  assert.equal(forward.angle, 0);
  assert.deepEqual([forward.width, forward.height], [2, 2]);
});

test('translation moves the center and corners without changing dimensions or angle', () => {
  const points = [[-3, 0], [1, 2], [2, -2], [0, 1]];
  const base = selectionEnclosure(cloud(points));
  const moved = selectionEnclosure(cloud(points.map(([x, y]) => [x + 100, y - 40])));
  close(moved.center.x, base.center.x + 100);
  close(moved.center.y, base.center.y - 40);
  close(moved.width, base.width);
  close(moved.height, base.height);
  close(moved.angle, base.angle);
});

test('acute triangle area ties retain their smallest angle across translations', () => {
  const points = [[0, 0], [10, 0], [3, 8]];
  const base = selectionEnclosure(cloud(points));
  assert.deepEqual([base.angle, base.width, base.height], [0, 10, 8]);
  for (const [dx, dy] of [[5000, 1667], [-20000, 6000], [999990, -999990], [-999990, 999990]]) {
    const movedPoints = points.map(([x, y]) => [x + dx, y + dy]);
    const moved = selectionEnclosure(cloud(movedPoints));
    close(moved.angle, base.angle);
    close(moved.width, base.width);
    close(moved.height, base.height);
    close(moved.center.x, base.center.x + dx);
    close(moved.center.y, base.center.y + dy);
    for (const p of movedPoints) assert.ok(contains(moved, p));
  }
});

test('small clouds agree with a brute-force all-pairs orientation reference', () => {
  let seed = 0x735a2d;
  const random = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return (seed / 0x100000000) * 20 - 10; };
  for (let sample = 0; sample < 80; sample += 1) {
    const points = Array.from({ length: 3 + sample % 6 }, () => [random(), random()]);
    const result = selectionEnclosure(cloud(points));
    const reference = bruteArea(points);
    assert.ok(Math.abs(area(result) - reference) <= 1e-7 * Math.max(1, reference), `sample ${sample}`);
    for (const p of points) assert.ok(contains(result, p), `sample ${sample} lost ${p}`);
  }
});

test('invalid and over-budget clouds fail before geometry work', () => {
  assert.throws(() => selectionEnclosure(null), TypeError);
  assert.throws(() => selectionEnclosure([group('a', [0, Infinity])]), TypeError);
  assert.throws(() => selectionEnclosure([group('a', [Number.MAX_VALUE, 0], [-Number.MAX_VALUE, 0])]), RangeError);
  assert.throws(() => selectionEnclosure([group('a', ...Array.from({ length: 100_001 }, () => [0, 0]))]), RangeError);
});

test('large convex hulls fail before the quadratic enclosure search', () => {
  const points = Array.from({ length: 2_049 }, (_, index) => {
    const angle = index * 2 * Math.PI / 2_049;
    return [Math.cos(angle), Math.sin(angle)];
  });
  assert.throws(
    () => selectionEnclosure(cloud(points)),
    { name: 'RangeError', message: 'selection hull exceeds 2048 points' },
  );
});

function contains(rect, [x, y], tolerance = 1e-8) {
  const dx = x - rect.center.x;
  const dy = y - rect.center.y;
  const c = Math.cos(rect.angle);
  const s = Math.sin(rect.angle);
  return Math.abs(dx * c + dy * s) <= rect.width / 2 + tolerance &&
    Math.abs(-dx * s + dy * c) <= rect.height / 2 + tolerance;
}

function bruteArea(points) {
  let best = Infinity;
  for (let i = 0; i < points.length; i += 1) {
    for (let j = i + 1; j < points.length; j += 1) {
      const [dx, dy] = [points[j][0] - points[i][0], points[j][1] - points[i][1]];
      if (dx === 0 && dy === 0) continue;
      const length = Math.hypot(dx, dy);
      const ux = dx / length;
      const uy = dy / length;
      const along = points.map(([x, y]) => x * ux + y * uy);
      const across = points.map(([x, y]) => -x * uy + y * ux);
      best = Math.min(best, (Math.max(...along) - Math.min(...along)) * (Math.max(...across) - Math.min(...across)));
    }
  }
  return best === Infinity ? 0 : best;
}
