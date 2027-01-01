import assert from 'node:assert/strict';
import test from 'node:test';
import { beginSelectionGridSnap } from './selection-grid-snap.mjs';

const point = (x, y) => ({ x, y });
const zero = point(0, 0);
const grid = { origin: zero, spacing: point(10, 20), rotationRadians: 0 };
const capture = { zoom: 1, tolerancePx: 5 };
const box = (id, x, y) => ({
  id, index: id, x, y, width: 6, height: 8, angle: 0.25,
  groupIds: ['group'], isDeleted: false,
});
const single = (lattice = grid, start = zero, down = zero) =>
  beginSelectionGridSnap([box('a', start.x, start.y)], ['a'], down, lattice);

function nearPoint(actual, expected) {
  assert.ok(Math.hypot(actual.x - expected.x, actual.y - expected.y) < 1e-10,
    JSON.stringify({ actual, expected }));
}

test('one correction moves the whole selection to a shifted rectangular grid', () => {
  const scene = [box('a', -14, 7), box('b', 5, -9), box('c', -50, -30)];
  const saved = structuredClone(scene);
  const shifted = { ...grid, origin: point(-33, -25) };
  const down = point(40, 8);
  // Unsnapped displacement (13, 1) puts the two minima at (-1, -8).
  const preview = (ids) =>
    beginSelectionGridSnap(scene, ids, down, shifted).preview(point(53, 9), capture);
  const result = preview(['b', 'a']);
  assert.deepEqual(result, preview(['a', 'b']));
  assert.equal(result.complete, true);
  assert.equal(result.snapped, true);
  assert.deepEqual(result.candidate.index, point(3, 1));
  assert.deepEqual(result.candidate.point, point(-3, -5));
  assert.deepEqual(result.correction, point(-2, 3));
  assert.deepEqual(result.scene, [box('a', -3, 11), box('b', 16, -5), scene[2]]);
  assert.deepEqual(result.guides, [
    { axis: 'x', start: point(-13, -5), end: point(7, -5) },
    { axis: 'y', start: point(-3, -25), end: point(-3, 15) },
  ]);
  assert.deepEqual(scene, saved);
});

test('capture uses one inclusive Euclidean radius in client pixels at every zoom', () => {
  const drag = single({ ...grid, spacing: point(40, 60) });
  for (const zoom of [0.5, 1, 2, 4]) {
    const pointer = point(3 / zoom, -4 / zoom);
    const hit = drag.preview(pointer, { zoom, tolerancePx: 5 });
    assert.equal(hit.snapped, true);
    assert.equal(hit.candidate.distancePx, 5);
    assert.deepEqual(hit.scene, [box('a', 0, 0)]);

    const miss = drag.preview(pointer, { zoom, tolerancePx: 4.99 });
    assert.equal(miss.complete, true);
    assert.equal(miss.snapped, false);
    assert.deepEqual(miss.candidate, hit.candidate);
    assert.deepEqual(miss.guides, []);
    assert.deepEqual(miss.correction, zero);
    assert.deepEqual(miss.scene, [box('a', pointer.x, pointer.y)]);
  }
  assert.equal(drag.preview(point(3, 4), { zoom: 2, tolerancePx: 5 }).snapped, false);
});

test('oblique grid projects around its origin and returns both rotated guide segments', () => {
  // Local unit axes (3/5, 4/5) and (-4/5, 3/5) with target local (20, -20).
  const rotated = { ...grid, origin: point(-12, -15), rotationRadians: Math.atan2(4, 3) };
  const result = single(rotated).preview(point(17, -13), capture);
  assert.equal(result.snapped, true);
  assert.deepEqual(result.candidate.index, point(2, -1));
  nearPoint(result.candidate.point, point(16, -11));
  nearPoint(result.correction, point(-1, 2));
  nearPoint(result.scene[0], point(16, -11));
  nearPoint(result.guides[0].start, point(10, -19));
  nearPoint(result.guides[0].end, point(22, -3));
  nearPoint(result.guides[1].start, point(32, -23));
  nearPoint(result.guides[1].end, point(0, 1));
});

test('halfway choices go away from the origin independently on both local axes', () => {
  const drag = single({ ...grid, origin: point(-30, -40), rotationRadians: Math.PI / 2 });
  for (const sign of [-1, 1]) {
    // The local offset (5, -30) rotates to (30, 5).
    const pointer = point(-30 + 30 * sign, -40 + 5 * sign);
    const result = drag.preview(pointer, { zoom: 1, tolerancePx: 12 });
    assert.equal(result.snapped, true);
    assert.deepEqual(result.candidate.index, point(sign, -2 * sign));
    assert.deepEqual(result.scene, [box('a', -30 + 40 * sign, -40 + 10 * sign)]);
  }
  const exact = drag.preview(point(10, -30), { zoom: 2, tolerancePx: 0 });
  assert.equal(exact.snapped, true);
  assert.deepEqual(exact.correction, zero);
  assert.equal(drag.preview(point(10.01, -30), { zoom: 2, tolerancePx: 0 }).snapped, false);
});

test('oblique projection keeps ties symmetric without shifting nearby points or the capture radius', () => {
  const drag = single({ ...grid, origin: point(-30, -40), rotationRadians: Math.atan2(4, 3) });
  for (const sign of [-1, 1]) {
    // (5, 10) in local axes maps to (-5, 10) in scene axes.
    const pointer = point(-30 - 5 * sign, -40 + 10 * sign);
    const hit = drag.preview(pointer, { zoom: 1, tolerancePx: 12 });
    assert.deepEqual(hit.candidate.index, point(sign, sign));
    nearPoint(hit.scene[0], point(-30 - 10 * sign, -40 + 20 * sign));
    const inside = point(pointer.x + 5e-9 * sign, pointer.y - 1e-8 * sign);
    assert.deepEqual(drag.preview(inside, capture).candidate.index, zero);
    const outside = drag.preview(pointer, { zoom: 1, tolerancePx: hit.candidate.distancePx - 1e-12 });
    assert.equal(outside.snapped, false);
  }
});

test('snapped and free previews always reuse the original capture and current metadata', () => {
  const scene = [box('a', 2, 4), box('b', 9, 13), box('c', 8, 11)];
  const ids = ['a', 'b'];
  const down = point(100, -50);
  const lattice = structuredClone(grid);
  const drag = beginSelectionGridSnap(scene, ids, down, lattice);
  ids.pop();
  down.x = 0;
  lattice.origin.y = 200;
  lattice.spacing.x = 7;
  lattice.rotationRadians = 1;
  const currentScene = [box('c', 40, 90), { ...box('b', 0, 0), opacity: 55 }, scene[0]];
  const saved = structuredClone(currentScene);
  const pointer = Object.freeze(point(107, -36));
  const first = drag.preview(pointer, { ...capture, currentScene });
  assert.deepEqual(first.scene, [
    currentScene[0], { ...box('b', 17, 29), opacity: 55 }, box('a', 10, 20),
  ]);
  const baseline = structuredClone(first);
  first.scene[1].x = 400;
  first.scene[1].groupIds.push('another');
  first.guides[0].start.x = -1;
  assert.deepEqual(currentScene, saved);
  let previous = baseline.scene;
  for (let i = 0; i < 10; i++) {
    const move = drag.preview(point(102, -45), { ...capture, currentScene: previous });
    assert.equal(move.snapped, false);
    assert.deepEqual(move.scene[2], box('a', 4, 9));
    const again = drag.preview(pointer, { ...capture, currentScene: move.scene });
    assert.deepEqual(again, baseline);
    previous = again.scene;
  }
});

function assertIncomplete(result, reason = 'unrepresentable-coordinate') {
  assert.deepEqual(result, { complete: false, reason, scene: null, snapped: false, guides: [] });
}

test('a missing or deleted member at either end blocks the entire preview', () => {
  const scene = [box('a', 0, 0), box('b', 6, 8)];
  for (const partial of [[scene[0]], [scene[0], { ...scene[1], isDeleted: true }]]) {
    for (const [start, currentScene] of [[partial, scene], [scene, partial]]) {
      const drag = beginSelectionGridSnap(start, ['a', 'b'], zero, grid);
      for (const pointer of [point(1, 2), point(5, 9)]) {
        assertIncomplete(drag.preview(pointer, { ...capture, currentScene }), 'vanished-target');
      }
    }
  }
  assert.deepEqual(scene, [box('a', 0, 0), box('b', 6, 8)]);
});

test('configuration requires finite geometry, positive spacing and zoom, and explicit tolerance', () => {
  for (const bad of [
    null, {}, { ...grid, origin: point(NaN, 0) }, { ...grid, rotationRadians: Infinity },
    ...[0, -1, Infinity, NaN, '4'].flatMap((value) => [
      { ...grid, spacing: point(value, 2) }, { ...grid, spacing: point(2, value) },
    ]),
  ]) assert.throws(() => single(bad), TypeError);
  assert.throws(() => beginSelectionGridSnap([], [], zero, grid), TypeError);
  const drag = single();
  for (const zoom of [undefined, 0, -1, NaN, Infinity, '1']) {
    assert.throws(() => drag.preview(zero, { ...capture, zoom }), TypeError);
  }
  for (const tolerancePx of [undefined, -1, NaN, Infinity, '2']) {
    assert.throws(() => drag.preview(zero, { ...capture, tolerancePx }), TypeError);
  }
});

test('unsafe cell indices, collapsed grid lines and arithmetic overflow return no geometry', () => {
  const max = Number.MAX_VALUE;
  assertIncomplete(single().preview(point(NaN, 0), capture));
  assertIncomplete(single().preview(point(2 ** 56, 0), capture));
  assertIncomplete(single({ ...grid, spacing: point(Number.MIN_VALUE, 1) }).preview(point(1, 0), capture));
  assertIncomplete(single({ ...grid, origin: point(-max, 0) }).preview(point(max, 0), capture));
  assertIncomplete(single({ ...grid, origin: point(1e20, 0) }).preview(point(1e20, 0), capture));
  assertIncomplete(single({ ...grid, spacing: point(max, 1) }).preview(point(max, 0), capture));
  assertIncomplete(single().preview(point(3, 4), { zoom: max, tolerancePx: 5 }));
  assertIncomplete(single().preview(point(0.25, 0), { zoom: Number.MIN_VALUE, tolerancePx: 0 }));
});

test('a correction lost at the pointer or at any member cannot claim a snap', () => {
  const down = point(1e20, 0);
  assertIncomplete(single(grid, point(1, 0), down).preview(down, capture));
  const scene = [box('a', 1, 0), box('b', 1e20, 0)];
  const drag = beginSelectionGridSnap(scene, ['a', 'b'], zero, grid);
  assertIncomplete(drag.preview(zero, capture));
  assert.deepEqual(scene, [box('a', 1, 0), box('b', 1e20, 0)]);
});

test('loss of movement on one axis blocks both free and snapped translations', () => {
  const scene = [box('a', 0, 0), box('b', 1e20, 0)];
  const drag = beginSelectionGridSnap(scene, ['a', 'b'], zero, grid);
  assertIncomplete(drag.preview(point(10, 20), capture));
  assertIncomplete(drag.preview(point(3, 9), capture));

  // A very long y step must not hide a swallowed x correction.
  const shifted = { origin: point(1, 1e8), spacing: point(10, 3e8) };
  const longStep = beginSelectionGridSnap(scene, ['a', 'b'], zero, shifted);
  assertIncomplete(longStep.preview(zero, { zoom: 1e-8, tolerancePx: 2 }));
});
