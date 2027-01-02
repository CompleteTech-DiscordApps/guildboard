import test from 'node:test';
import assert from 'node:assert/strict';
import { createShapeDragPreview, finishShapeDrag } from './shape-drag.mjs';

const template = (type = 'rectangle', extra = {}) => ({
  schemaVersion: 1,
  id: '123e4567-e89b-42d3-a456-426614174000',
  elementRevision: '1',
  type,
  x: 0,
  y: 0,
  width: 0,
  height: 0,
  angle: 0,
  strokeColor: '#000000',
  backgroundColor: 'transparent',
  strokeWidth: 1,
  opacity: 100,
  index: 'a0',
  groupIds: [],
  isDeleted: false,
  link: null,
  locked: false,
  boundTextId: null,
  ...extra,
});

test('normalizes all drag directions and preserves both corners', () => {
  const cases = [
    { end: [12, 18], expected: [4, 7, 8, 11] },
    { end: [-4, 18], expected: [-4, 7, 8, 11] },
    { end: [12, -4], expected: [4, -4, 8, 11] },
    { end: [-4, -4], expected: [-4, -4, 8, 11] },
  ];
  for (const type of ['rectangle', 'diamond', 'ellipse']) {
    for (const { end, expected } of cases) {
      const result = createShapeDragPreview(template(type), [4, 7], end);
      assert.ok(result);
      assert.equal(result.type, type);
      assert.deepEqual([result.x, result.y, result.width, result.height], expected);
      assert.equal(Math.min(result.x, result.x + result.width), Math.min(4, end[0]));
      assert.equal(Math.max(result.x, result.x + result.width), Math.max(4, end[0]));
      assert.equal(Math.min(result.y, result.y + result.height), Math.min(7, end[1]));
      assert.equal(Math.max(result.y, result.y + result.height), Math.max(7, end[1]));
    }
  }
});

test('zero extents and fractional coordinates remain valid', () => {
  const point = createShapeDragPreview(template('ellipse'), [1.25, -2.5], [1.25, 4.75]);
  assert.ok(point);
  assert.deepEqual([point.x, point.y, point.width, point.height], [1.25, -2.5, 0, 7.25]);
  const horizontal = createShapeDragPreview(template('diamond'), [0.1, 0.2], [3.3, 0.2]);
  assert.ok(horizontal);
  assert.deepEqual([horizontal.x, horizontal.y, horizontal.width, horizontal.height], [0.1, 0.2, 3.1999999999999997, 0]);
});

test('each pointer update uses the original anchor without mutating its template', () => {
  const source = template('rectangle', { x: 9, y: 10, width: 2, height: 3 });
  const original = structuredClone(source);
  const first = createShapeDragPreview(source, [10.5, -3.25], [2.75, 1.5]);
  const second = createShapeDragPreview(source, [10.5, -3.25], [8.25, 6.75]);
  const revisited = createShapeDragPreview(source, [10.5, -3.25], [2.75, 1.5]);
  assert.deepEqual([first.x, first.y, first.width, first.height], [2.75, -3.25, 7.75, 4.75]);
  assert.deepEqual(second, createShapeDragPreview(source, [10.5, -3.25], [8.25, 6.75]));
  assert.deepEqual(revisited, first);
  assert.deepEqual(source, original);
});

test('final validation rejects overflow and unsupported or invalid templates', () => {
  const valid = template('rectangle');
  assert.equal(finishShapeDrag(valid, [999999, 0], [1000001, 1]), null);
  assert.equal(finishShapeDrag(valid, [-1000000, 0], [1000000, 1]), null);
  assert.equal(finishShapeDrag(template('line'), [0, 0], [1, 1]), null);
  assert.equal(finishShapeDrag(template('rectangle', { id: 'bad' }), [0, 0], [1, 1]), null);
  assert.equal(createShapeDragPreview(valid, [Number.NaN, 0], [1, 1]), null);
  assert.equal(createShapeDragPreview(valid, [0, 0], [Number.POSITIVE_INFINITY, 1]), null);
  assert.equal(finishShapeDrag(valid, [0, 0], [1, 1], { cancelled: true }), null);
});

test('final validation accepts exact coordinate limits and allowed zero extent', () => {
  const candidate = finishShapeDrag(template('rectangle'), [-1_000_000, 1_000_000], [-1_000_000, 1_000_000]);
  assert.ok(candidate);
  assert.deepEqual([candidate.x, candidate.y, candidate.width, candidate.height], [-1_000_000, 1_000_000, 0, 0]);
  assert.equal(finishShapeDrag(template('ellipse'), [1_000_000, -1_000_000], [999_999, -999_999])?.width, 1);
});

test('cancel path returns no candidate', () => {
  assert.equal(finishShapeDrag(template('diamond'), [0, 0], [10, 10], { cancelled: true }), null);
  assert.deepEqual(finishShapeDrag(template('diamond'), [0, 0], [10, 10]), createShapeDragPreview(template('diamond'), [0, 0], [10, 10]));
});
