import assert from 'node:assert/strict';
import test from 'node:test';
import { previewLassoSelection } from './lasso-preview.mjs';

const id = (value) => `object-${value}`;
const polygon = (...coordinates) => coordinates.map(([x, y]) => ({ x, y }));
const box = (left, top, right, bottom) => polygon(
  [left, top], [right, top], [right, bottom], [left, bottom],
);
const object = (key, index, outline, fields = {}) => ({
  id: id(key), index, outline, isDeleted: false, available: true, ...fields,
});
const lasso = box(0, 0, 10, 10);

test('containment handles a concave object outline and preserves display ordering', () => {
  const concave = polygon([2, 2], [8, 2], [8, 4], [4, 4], [4, 8], [2, 8]);
  const result = previewLassoSelection({
    trace: lasso,
    objects: [object('later', 'b0', box(1, 1, 3, 3)), object('concave', 'a0', concave)],
    mode: 'containment',
  });
  assert.deepEqual(result.live, [id('concave'), id('later')]);
  assert.equal(result.status, 'complete');
});

test('intersection detects edge crossings when neither polygon has an enclosed vertex', () => {
  const result = previewLassoSelection({
    trace: box(0, 0, 4, 4),
    objects: [object('crossing', 'a0', box(-1, 1, 5, 2))],
    mode: 'intersection',
  });
  assert.deepEqual(result.live, [id('crossing')]);
});

test('reversed traces and duplicate consecutive samples keep the same selection', () => {
  const objects = [object('inside', 'a0', box(2, 2, 3, 3)), object('outside', 'a1', box(20, 20, 21, 21))];
  const duplicateTrace = [lasso[0], lasso[0], lasso[1], lasso[1], ...lasso.slice(2), lasso[0]];
  const expected = previewLassoSelection({ trace: lasso, objects });
  assert.deepEqual(previewLassoSelection({ trace: [...lasso].reverse(), objects }), expected);
  assert.deepEqual(previewLassoSelection({ trace: duplicateTrace, objects }), expected);
});

test('boundary contact counts as intersection and as contained', () => {
  const touching = object('touching', 'a0', box(10, 2, 12, 4));
  assert.deepEqual(previewLassoSelection({ trace: lasso, objects: [touching] }).live, [id('touching')]);
  assert.deepEqual(previewLassoSelection({ trace: lasso, objects: [touching], mode: 'containment' }).live, []);
  const insideTouch = object('inside-touch', 'a0', box(8, 2, 10, 4));
  assert.deepEqual(previewLassoSelection({ trace: lasso, objects: [insideTouch], mode: 'containment' }).live, [id('inside-touch')]);
});

test('self-crossing traces use even-odd fill and reversing them is stable', () => {
  const bowTie = polygon([0, 0], [10, 10], [0, 10], [10, 0]);
  const objects = [object('upper-lobe', 'a0', box(4, 1, 6, 3)), object('gap', 'a1', box(4.3, 4.8, 4.7, 5.2))];
  const result = previewLassoSelection({ trace: bowTie, objects, mode: 'containment' });
  assert.deepEqual(result.live, [id('upper-lobe')]);
  assert.deepEqual(previewLassoSelection({ trace: [...bowTie].reverse(), objects, mode: 'containment' }), result);
});

test('additive selection unions live IDs and excludes deleted or unavailable objects', () => {
  const objects = [
    object('new', 'a0', box(2, 2, 3, 3)),
    object('kept', 'a1', box(20, 20, 21, 21)),
    object('deleted', 'a2', box(2, 2, 3, 3), { isDeleted: true }),
    object('unavailable', 'a3', box(2, 2, 3, 3), { available: false }),
  ];
  const result = previewLassoSelection({ trace: lasso, objects, additiveIds: [id('kept'), id('deleted'), id('unavailable')] });
  assert.deepEqual(result.live, [id('new'), id('kept')]);
  assert.deepEqual(result.vanished, [id('deleted'), id('unavailable')]);
});

test('work exhaustion is explicit and returns no partial selection', () => {
  const result = previewLassoSelection({
    trace: lasso,
    objects: [object('first', 'a0', box(2, 2, 3, 3)), object('second', 'a1', box(4, 4, 5, 5))],
    workLimit: 1,
  });
  assert.deepEqual(result, { status: 'incomplete', reason: 'work-limit', work: 2, live: [], vanished: [] });
});

test('invalid traces and budgets are rejected', () => {
  assert.throws(() => previewLassoSelection({ trace: [{ x: 0, y: 0 }, { x: 1, y: 0 }], objects: [] }), TypeError);
  assert.throws(() => previewLassoSelection({ trace: lasso, objects: [], workLimit: 0 }), TypeError);
});
