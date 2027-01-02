import assert from 'node:assert/strict';
import test from 'node:test';
import { hitTestPoint } from './hit-test.mjs';

const id = (n) => `element-${String(n).padStart(2, '0')}`;
const base = (n, fields = {}) => ({
  schemaVersion: 1, id: id(n), elementRevision: '1', type: 'rectangle',
  x: 0, y: 0, width: 10, height: 10, angle: 0, strokeWidth: 1,
  index: String(n).padStart(4, '0'), isDeleted: false, points: [], text: '',
  ...fields,
});

test('frontmost geometric hit wins when the front bounding box contains empty space', () => {
  const back = base(1, { type: 'rectangle', x: 0, y: 0, width: 20, height: 20 });
  const front = base(2, { type: 'diamond', x: 0, y: 0, width: 20, height: 20, index: '0002' });
  assert.equal(hitTestPoint([back, front], { x: 1, y: 1 }, 0), back.id);
  assert.equal(hitTestPoint([back, front], { x: 10, y: 10 }, 0), front.id);
});

test('rotated diamond uses inverse rotation and ignores its empty corners', () => {
  const diamond = base(1, { type: 'diamond', x: 0, y: 0, width: 20, height: 20, angle: Math.PI / 4 });
  assert.equal(hitTestPoint([diamond], { x: 10, y: 5 }, 0), diamond.id);
  assert.equal(hitTestPoint([diamond], { x: 1, y: 1 }, 0), null);
});

test('ellipse interior hits and outside edge uses tolerance', () => {
  const ellipse = base(1, { type: 'ellipse', x: 0, y: 0, width: 20, height: 10 });
  assert.equal(hitTestPoint([ellipse], { x: 10, y: 5 }, 0), ellipse.id);
  assert.equal(hitTestPoint([ellipse], { x: 21, y: 5 }, 1), ellipse.id);
  assert.equal(hitTestPoint([ellipse], { x: 21.01, y: 5 }, 1), null);
});

test('line, arrow and freehand use closest polyline segment, with exact tolerance edge', () => {
  for (const type of ['line', 'arrow', 'freedraw']) {
    const stroke = base(1, { type, x: 5, y: 5, width: 0, height: 0,
      points: [[0, 0], [10, 0], [10, 10]] });
    assert.equal(hitTestPoint([stroke], { x: 17, y: 12 }, 2), stroke.id, `${type} at edge`);
    assert.equal(hitTestPoint([stroke], { x: 17.001, y: 12 }, 2), null, `${type} beyond edge`);
  }
});

test('repeated points and a single point do not divide by zero', () => {
  const repeated = base(1, { type: 'line', x: 4, y: 7, width: 0, height: 0,
    points: [[0, 0], [0, 0], [0, 0]] });
  assert.equal(hitTestPoint([repeated], { x: 7, y: 11 }, 5), repeated.id);
  assert.equal(hitTestPoint([repeated], { x: 7, y: 12.01 }, 5), null);
});

test('text remains within its supplied rotated box', () => {
  const text = base(1, { type: 'text', x: 0, y: 0, width: 20, height: 10, angle: Math.PI / 2 });
  assert.equal(hitTestPoint([text], { x: 10, y: -4 }, 0), text.id);
  assert.equal(hitTestPoint([text], { x: 10, y: -5.01 }, 0), null);
});

test('scene ordering and ID tie-break choose the top live element; tombstones are skipped', () => {
  const lower = base(1, { index: 'same' });
  const upper = base(2, { index: 'same' });
  const deleted = base(3, { index: 'zzzz', isDeleted: true });
  assert.equal(hitTestPoint([upper, deleted, lower], { x: 5, y: 5 }, 0), upper.id);
});

test('frozen scene and point stay unchanged', () => {
  const element = Object.freeze(base(1, { type: 'line', points: Object.freeze([[0, 0], [10, 0]]) }));
  const scene = Object.freeze([element]);
  const point = Object.freeze({ x: 5, y: 0 });
  assert.equal(hitTestPoint(scene, point, 0), element.id);
  assert.deepEqual(element.points, [[0, 0], [10, 0]]);
  assert.deepEqual(point, { x: 5, y: 0 });
});

test('invalid point and tolerance are rejected', () => {
  assert.throws(() => hitTestPoint([], { x: NaN, y: 0 }, 1), TypeError);
  assert.throws(() => hitTestPoint([], { x: 0, y: 0 }, -1), TypeError);
});
