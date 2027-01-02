import assert from 'node:assert/strict';
import test from 'node:test';
import { checkSceneTransformResiduals } from './scene-transform-residuals.mjs';

const box = (id, fields = {}) => ({
  id, index: id, type: 'rectangle', ownerId: 'alice', groupIds: [],
  x: 0, y: 0, width: 4, height: 2, angle: 0, ...fields,
});
const path = box('p', {
  type: 'line', points: [[0, 0], [1, 1], [3, 1], [4, 2]],
});
const transform = {
  pivot: { x: 0, y: 0 }, rotationRadians: 0, translation: { x: 5, y: -3 },
};
const options = { positionTolerance: 1e-9, angleTolerance: 1e-10, transform };
const check = (before, after, selectedIds, overrides = {}) =>
  checkSceneTransformResiduals({ before, after, selectedIds, ...options, ...overrides });

test('rotates pre-rotated members about an external pivot then translates, independent of input order', () => {
  const a = box('a', { x: 10, y: 3, angle: Math.PI / 2, groupIds: ['g'] });
  const p = { ...path, groupIds: ['g'] };
  const b = box('b', { x: 50 });
  // About (5, 10), then +(5, -3), the centers (12, 4) and (2, 1)
  // land at (16, 14) and (19, 4). Angles differ by a full turn.
  const before = [a, p, b];
  const after = [b, { ...p, x: 17, y: 3, angle: -3 * Math.PI / 2 },
    { ...a, x: 14, y: 13, angle: -Math.PI }];
  const input = { transform: { ...transform, pivot: { x: 5, y: 10 }, rotationRadians: Math.PI / 2 } };
  const original = structuredClone({ before, after, input });
  const result = check(before, after, ['p', 'a'], input);
  assert.equal(result.ok, true);
  assert.deepEqual(result.deviations, []);
  assert.deepEqual(check([...before].reverse(), [...after].reverse(), ['a', 'p'], input), result);
  assert.deepEqual({ before, after, input }, original);
});

test('isolates the selected group member left behind by a translation', () => {
  const a = box('a', { groupIds: ['g'] });
  const b = box('b', { groupIds: ['g'], x: 10 });
  const result = check([a, b], [{ ...a, x: 5, y: -3 }, b], ['a', 'b']);
  assert.equal(result.ok, false);
  assert.deepEqual(result.deviations.map(d => [d.id, d.kind, d.index, d.error]),
    [0, 1, 2, 3].map(i => ['b', 'corner', i, Math.hypot(5, 3)]));
  assert.deepEqual(result.unexpectedChanges, []);
});

test('opposing interior vertex errors survive unchanged bounds and centroid', () => {
  const moved = { ...path, x: 5, y: -3, points: [[0, 0], [2, 1], [2, 1], [4, 2]] };
  const result = check([path], [moved], ['p']);
  assert.equal(result.ok, false);
  assert.deepEqual(result.deviations, [
    { id: 'p', kind: 'vertex', index: 1, expected: { x: 6, y: -2 }, actual: { x: 7, y: -2 }, error: 1 },
    { id: 'p', kind: 'vertex', index: 2, expected: { x: 8, y: -2 }, actual: { x: 7, y: -2 }, error: 1 },
  ]);
});

test('measures a rotated path in world coordinates and reports changed vertex counts', () => {
  const p = { ...path, type: 'freedraw', angle: Math.PI / 2 };
  const moved = { ...p, x: 5, y: -3, points: [{ x: 1, y: 0 }, ...p.points.slice(1, 3)] };
  const result = check([p], [moved], ['p']);
  assert.equal(result.ok, false);
  assert.deepEqual(result.unexpectedChanges, [{ id: 'p', fields: ['points.length'] }]);
  assert.deepEqual(result.deviations, [
    { id: 'p', kind: 'vertex', index: 0, expected: { x: 8, y: -4 }, actual: { x: 8, y: -3 }, error: 1 },
  ]);
});

test('separates missing, added and ambiguous identities from geometry', () => {
  const a = box('a');
  const b = box('b');
  const c = box('c');
  const result = check([a, a, b, c], [a, b, b, { ...c, isDeleted: true }, box('d')], ['a', 'b', 'c', 'e', 'e']);
  assert.equal(result.ok, false);
  assert.deepEqual(result.missingIds, { before: ['e'], after: ['c', 'e'] });
  assert.deepEqual(result.addedIds, ['d']);
  assert.deepEqual(result.duplicateIds, { before: ['a'], after: ['b'], selected: ['e'] });
  assert.deepEqual(result.deviations, []);
});

test('reports ownership, nested groups, unselected movement and other unexpected edits separately', () => {
  const a = box('a', { groupIds: ['inner', 'outer'] });
  const b = box('b', { style: { stroke: 'red' } });
  const after = [
    { ...a, x: 5, y: -3, groupIds: ['outer', 'inner'], ownerId: 'bob' },
    { ...b, y: 1, style: { stroke: 'blue' } },
    { ...path, ownerId: 'bob', points: [[0, 0], [4, 1], [3, 1], [4, 2]] },
  ];
  const result = check([a, b, path], after, ['a']);
  assert.equal(result.ok, false);
  assert.deepEqual(result.unexpectedChanges, [
    { id: 'a', fields: ['groupIds', 'ownerId'] },
    { id: 'b', fields: ['geometry', 'style'] },
    { id: 'p', fields: ['geometry', 'ownerId'] },
  ]);
  assert.deepEqual(result.deviations, []);
});

test('compares relative layer order across the selection by index then ID', () => {
  const a = box('a');
  const b = box('b');
  const moved = { ...a, x: 5, y: -3 };
  assert.equal(check([b, a], [{ ...moved, index: 'b' }, b], ['a']).ok, true);
  const result = check([a, b], [{ ...moved, index: 'z' }, b], ['a']);
  assert.equal(result.ok, false);
  assert.deepEqual(result.changedRelativeOrder, { before: ['a', 'b'], after: ['b', 'a'] });
});

test('uses inclusive Euclidean and wrapped radian tolerances independently', () => {
  const a = box('a', { width: 0, height: 0 });
  const moved = { ...a, x: 8, y: 1, angle: 2 * Math.PI + 0.125 };
  const tolerances = { positionTolerance: 5, angleTolerance: 0.125 };
  assert.equal(check([a], [moved], ['a'], tolerances).ok, true);
  const angle = check([a], [moved], ['a'], { ...tolerances, angleTolerance: 0.1 });
  assert.equal(angle.ok, false);
  assert.deepEqual(angle.deviations.map(d => [d.kind, d.error]), [['angle', 0.125]]);
  const distance = check([a], [moved], ['a'], { ...tolerances, positionTolerance: 4.9 });
  assert.equal(distance.deviations.length, 4);
});

test('bounds both scenes including corners, unrelated elements and duplicate paths before reading vertices', () => {
  const a = box('a');
  const moved = { ...a, x: 5, y: -3 };
  const run = maxTotalPoints => check([a, path], [path, moved], ['a'], { maxTotalPoints });
  assert.equal(run(24).ok, true);
  assert.deepEqual(run(23), { supported: false, reason: 'point-limit-exceeded' });
  const points = new Array(4);
  Object.defineProperty(points, 0, { get() { assert.fail('over-budget point read'); } });
  assert.deepEqual(check([{ ...path, points }, path], [path], ['p'], { maxTotalPoints: 16 }),
    { supported: false, reason: 'point-limit-exceeded' });
});

test('rejects invalid tolerances, limits, transforms and geometry without a partial verdict', () => {
  for (const key of ['positionTolerance', 'angleTolerance', 'maxTotalPoints']) {
    for (const value of [NaN, Infinity, -1, '1', null]) {
      assert.equal(check([path], [path], ['p'], { [key]: value }).supported, false);
    }
  }
  for (const overrides of [
    { angleTolerance: undefined }, { positionTolerance: undefined }, { maxTotalPoints: 1.5 },
    { transform: { ...transform, rotationRadians: NaN } },
    { transform: { ...transform, translation: { x: Infinity, y: 0 } } },
    { transform: { ...transform, pivot: { y: 0 } } },
  ]) assert.equal(check([path], [path], ['p'], overrides).supported, false);
  for (const fields of [
    { x: Infinity }, { angle: NaN }, { height: -1 }, { ownerId: undefined }, { groupIds: [null] },
    { points: new Array(2) }, { points: [[0, 0], [1, NaN]] }, { startBinding: { elementId: 'a' } },
    { x: Number.MAX_VALUE, width: Number.MAX_VALUE },
  ]) {
    const bad = { ...path, ...fields };
    const snapshot = structuredClone(bad);
    assert.equal(check([path], [bad], ['p']).supported, false);
    assert.deepEqual(bad, snapshot);
  }
});

test('a turn about the correct center cannot mask wrong local corner orientation', () => {
  const a = box('a');
  const wrong = { ...a, x: 5, y: -3, angle: Math.PI };
  const result = check([a], [wrong], ['a']);
  assert.equal(result.ok, false);
  assert.deepEqual(result.deviations.map(d => d.kind), ['angle', 'corner', 'corner', 'corner', 'corner']);
  const first = result.deviations[1];
  assert.deepEqual(first.expected, { x: 5, y: -3 });
  assert.ok(Math.abs(first.actual.x - 9) < 1e-9 && Math.abs(first.actual.y + 1) < 1e-9);
});

test('reports lost vertices even when every surviving vertex is correct', () => {
  const moved = { ...path, x: 5, y: -3, points: path.points.slice(0, -1) };
  const result = check([path], [moved], ['p']);
  assert.equal(result.ok, false);
  assert.deepEqual(result.unexpectedChanges, [{ id: 'p', fields: ['points.length'] }]);
  assert.deepEqual(result.deviations, []);
});

test('refuses overflow in the expected position and the distance between finite positions', () => {
  const huge = box('a', { x: Number.MAX_VALUE });
  const overflow = { supported: false, reason: 'nonfinite-result' };
  assert.deepEqual(check([huge], [huge], ['a'], {
    transform: { ...transform, translation: { x: Number.MAX_VALUE, y: 0 } },
  }), overflow);
  assert.deepEqual(check([huge], [{ ...huge, x: -Number.MAX_VALUE }], []), overflow);
});

test('a non-rigid request cannot be certified by ignoring an extra transform component', () => {
  const a = box('a');
  assert.deepEqual(check([a], [{ ...a, x: 5, y: -3 }], ['a'], {
    transform: { ...transform, scale: 2 },
  }), { supported: false, reason: 'invalid-transform' });
});
