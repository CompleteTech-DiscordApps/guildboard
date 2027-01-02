import assert from 'node:assert/strict';
import test from 'node:test';
import { MARQUEE_LIMITS, selectMarquee } from './marquee.mjs';

const element = (id, type, fields = {}) => ({
  id,
  type,
  x: 0,
  y: 0,
  width: 10,
  height: 10,
  angle: 0,
  isDeleted: false,
  ...fields,
});

test('normalizes reversed drags and returns separate scene-ordered inside and partial sets', () => {
  const scene = [
    element('inside', 'rectangle', { x: 2, y: 2, width: 2, height: 2 }),
    element('partial', 'rectangle', { x: 9, y: 2, width: 4, height: 2 }),
    element('deleted', 'rectangle', { x: 1, y: 1, isDeleted: true }),
    element('outside', 'rectangle', { x: 20, y: 20 }),
  ];
  assert.deepEqual(selectMarquee(scene, [10, 10], [0, 0]), {
    inside: ['inside'],
    intersecting: ['partial'],
  });
});

test('rotated boxes do not hit empty corners of their axis-aligned bounds', () => {
  const diamondBox = element('rotated', 'rectangle', { x: 0, y: 0, width: 10, height: 10, angle: Math.PI / 4 });
  assert.deepEqual(selectMarquee([diamondBox], [-0.01, -0.01], [0.01, 0.01]), {
    inside: [],
    intersecting: [],
  });
  assert.deepEqual(selectMarquee([diamondBox], [4.9, 4.9], [5.1, 5.1]), {
    inside: [],
    intersecting: ['rotated'],
  });
});

test('ellipse edge tangencies count as intersections while full containment is reported separately', () => {
  const ellipse = element('oval', 'ellipse', { x: 0, y: 0, width: 10, height: 6 });
  assert.deepEqual(selectMarquee([ellipse], [10, 2], [12, 4]), { inside: [], intersecting: ['oval'] });
  assert.deepEqual(selectMarquee([ellipse], [-1, -1], [11, 7]), { inside: ['oval'], intersecting: [] });
  const rotated = element('rotated-oval', 'ellipse', { x: 0, y: 0, width: 8, height: 2, angle: Math.PI / 4 });
  assert.deepEqual(selectMarquee([rotated], [4, -0.01], [4.02, 0.01]), {
    inside: [],
    intersecting: ['rotated-oval'],
  });
});

test('freehand and line segments crossing the marquee are found with endpoints outside', () => {
  const scene = [
    element('line', 'line', { x: -10, y: 5, points: [[0, 0], [20, 0]] }),
    element('stroke', 'freedraw', { x: -10, y: -10, points: [[0, 0], [5, 15], [20, 20]] }),
    element('arrow', 'arrow', { x: -10, y: 20, points: [[0, 0], [20, 0]] }),
  ];
  assert.deepEqual(selectMarquee(scene, [0, 0], [10, 10]), { inside: [], intersecting: ['line', 'stroke'] });
});

test('diamonds and degenerate rectangles use their actual geometry and include touching', () => {
  const diamond = element('diamond', 'diamond', { x: 0, y: 0, width: 10, height: 10 });
  assert.deepEqual(selectMarquee([diamond], [4.9, 4.9], [5.1, 5.1]), { inside: [], intersecting: ['diamond'] });
  assert.deepEqual(selectMarquee([diamond], [-1, -1], [11, 11]), { inside: ['diamond'], intersecting: [] });
  const line = element('line', 'line', { x: 0, y: 0, points: [[-2, 0], [2, 0]] });
  assert.deepEqual(selectMarquee([line], [0, 0], [0, 0]), { inside: [], intersecting: ['line'] });
});

test('empty scenes, input validation and configured scene and point bounds are handled', () => {
  assert.deepEqual(selectMarquee([], [0, 0], [1, 1]), { inside: [], intersecting: [] });
  assert.throws(() => selectMarquee(null, [0, 0], [1, 1]), TypeError);
  assert.throws(() => selectMarquee([], [0, Infinity], [1, 1]), TypeError);
  assert.throws(() => selectMarquee(Array(MARQUEE_LIMITS.sceneElements + 1).fill(element('x', 'rectangle')), [0, 0], [1, 1]), RangeError);
  const tooManyPoints = element('long', 'line', {
    points: Array(MARQUEE_LIMITS.pointsPerElement + 1).fill([0, 0]),
  });
  assert.throws(() => selectMarquee([tooManyPoints], [0, 0], [1, 1]), RangeError);
});
