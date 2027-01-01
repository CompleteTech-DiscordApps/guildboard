import assert from 'node:assert/strict';
import test from 'node:test';
import { previewPathVertexEdit } from './path-anchors.mjs';
import { previewPathRangeStraighten } from './path-range-straighten.mjs';

function path(coords, overrides = {}) {
  const points = coords.map(([x, y]) => ({ x, y }));
  return {
    id: 'path-a', type: 'line', x: -14, y: 21, angle: 0,
    width: Math.max(...points.map(p => p.x)) - Math.min(...points.map(p => p.x)),
    height: Math.max(...points.map(p => p.y)) - Math.min(...points.map(p => p.y)),
    points, startBinding: null, endBinding: null,
    customData: { tags: ['original'] }, ...overrides,
  };
}

function worldVertices({ x, y, width, height, angle, points }) {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return points.map(point => {
    const dx = point.x - width / 2;
    const dy = point.y - height / 2;
    return {
      x: x + width / 2 + dx * c - dy * s,
      y: y + height / 2 + dx * s + dy * c,
    };
  });
}

function close(actual, expected) {
  assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} differs from ${expected}`);
}

function closePoints(actual, expected) {
  assert.equal(actual.length, expected.length);
  actual.forEach((point, index) => {
    close(point.x, expected[index].x);
    close(point.y, expected[index].y);
  });
}

test('either selection direction keeps the rotated arrow in path order and reports the original range', () => {
  const source = path([[4, 6], [7, 4], [0, 0], [30, 20], [17, 4], [19, 9]], {
    type: 'arrow', angle: -Math.PI / 3, startArrowhead: 'dot', endArrowhead: 'triangle',
  });
  const snapshot = structuredClone(source);
  const before = worldVertices(source);
  const result = previewPathRangeStraighten(source, 4, 1);
  assert.equal(result.supported, true);
  assert.deepEqual(result, previewPathRangeStraighten(source, 1, 4));
  assert.deepEqual(result.originalRange, { startIndex: 1, endIndex: 4 });
  assert.equal(result.removedCount, 2);
  close(result.maxDisplacement, Math.hypot(13, 16));
  const { element } = result;
  assert.equal(element.width, 15);
  assert.equal(element.height, 5);
  closePoints(element.points, [{ x: 0, y: 2 }, { x: 3, y: 0 }, { x: 13, y: 0 }, { x: 15, y: 5 }]);
  closePoints(worldVertices(element), [before[0], before[1], before[4], before[5]]);
  for (const key of ['id', 'type', 'angle', 'startArrowhead', 'endArrowhead', 'startBinding', 'endBinding']) {
    assert.equal(element[key], source[key]);
  }
  assert.deepEqual(Object.keys(element).sort(), Object.keys(source).sort());
  element.points[0].x = 100;
  element.customData.tags.push('preview');
  assert.deepEqual(source, snapshot);
});

test('the largest distance uses the finite segment, including either endpoint and its interior', () => {
  for (const [bend, expected] of [
    [[-3, -4], 5], [[9, 12], 5], [[-1, 7], 5], [[3, 4], 0],
  ]) {
    const source = path([[0, 0], bend, [6, 8]]);
    const result = previewPathRangeStraighten(source, 0, 2);
    assert.equal(result.supported, true);
    close(result.maxDisplacement, expected);
  }
  const source = path([[0, 0], [1, 2], [4, 9], [8, 1], [10, 0]]);
  assert.equal(previewPathRangeStraighten(source, 0, 4).maxDisplacement, 9);
});

test('adjacent vertices yield a detached no-op, including a two-point line', () => {
  for (const coords of [[[2, 3], [5, 4]], [[2, 3], [5, 4], [1, 7]]]) {
    const source = path(coords, { angle: 0.4 });
    const result = previewPathRangeStraighten(source, 1, 0);
    assert.deepEqual(result, {
      supported: true, element: source, originalRange: { startIndex: 0, endIndex: 1 },
      removedCount: 0, maxDisplacement: 0,
    });
    assert.notEqual(result.element, source);
    assert.notEqual(result.element.points[0], source.points[0]);
    assert.notEqual(result.element.customData.tags, source.customData.tags);
  }
});

test('a closed-looking path keeps repeated vertices by index and never wraps the selection', () => {
  const source = path([[0, 0], [0, 0], [3, 4], [3, 4], [0, 0], [7, 0], [0, 0]]);
  const result = previewPathRangeStraighten(source, 4, 1);
  assert.equal(result.supported, true);
  assert.equal(result.maxDisplacement, 5);
  assert.equal(result.removedCount, 2);
  assert.deepEqual(result.element.points, [source.points[0], source.points[1], ...source.points.slice(4)]);
  const all = previewPathRangeStraighten(source, 0, 6);
  assert.equal(all.supported, true);
  assert.equal(all.maxDisplacement, 7);
  assert.deepEqual([all.element.width, all.element.height], [0, 0]);
  assert.deepEqual(all.element.points, [{ x: 0, y: 0 }, { x: 0, y: 0 }]);
});

test('a repeated end has exactly zero displacement and saved point lists stay intact', () => {
  const source = path([[0, 0], [1, 5], [1, 5]]);
  source.customData.originalPoints = source.points;
  const result = previewPathRangeStraighten(source, 0, 2);
  assert.equal(result.supported, true);
  assert.equal(result.maxDisplacement, 0);
  assert.deepEqual(result.element.customData.originalPoints, source.points);
  assert.notEqual(result.element.customData.originalPoints, source.points);
  assert.equal(source.points.length, 3);
});

test('removing all bends preserves both endpoints with flat or point-sized bounds', () => {
  for (const coords of [
    [[0, 0], [0, 2], [0, 5], [0, 9]],
    [[0, 0], [3, 0], [3, 0], [7, 0]],
    [[0, 0], [0, 0], [0, 0]],
    [[9, 3], [0, 8], [3, 0], [2, 3]],
  ]) {
    const source = path(coords, { angle: Math.PI / 5 });
    const before = worldVertices(source);
    const result = previewPathRangeStraighten(source, 0, coords.length - 1);
    assert.equal(result.supported, true);
    assert.equal(result.removedCount, coords.length - 2);
    closePoints(worldVertices(result.element), [before[0], before.at(-1)]);
    assert.equal(result.element.height * result.element.width, 0);
  }
});

test('every interval of small paths agrees with repeated single-vertex removal', () => {
  for (const source of [
    path([[0, 4], [3, 9], [4, 0], [6, 7], [11, 3]]),
    path([[2, 8], [-1, 3], [0, 4], [0, 4], [2, 8]], { angle: 0.77, type: 'arrow' }),
    path([[0, 0], [0, 6], [0, 3], [0, 0]], { angle: -Math.PI / 2 }),
  ]) {
    const before = worldVertices(source);
    for (let start = 0; start < source.points.length - 1; start++) {
      for (let end = start + 1; end < source.points.length; end++) {
        let expected = source;
        for (let index = end - 1; index > start; index--) {
          const single = previewPathVertexEdit(expected, { kind: 'remove', index });
          assert.equal(single.supported, true);
          expected = single.element;
        }
        const result = previewPathRangeStraighten(source, start, end);
        assert.equal(result.supported, true);
        assert.deepEqual(result.originalRange, { startIndex: start, endIndex: end });
        assert.equal(result.removedCount, end - start - 1);
        const { element } = result;
        for (const key of ['x', 'y', 'width', 'height', 'angle']) close(element[key], expected[key]);
        closePoints(element.points, expected.points);
        closePoints(worldVertices(element), [...before.slice(0, start + 1), ...before.slice(end)]);
      }
    }
  }
});

function refuse(source, reason, start = 0, end = 2, options) {
  const snapshot = structuredClone(source);
  assert.deepEqual(previewPathRangeStraighten(source, start, end, options), { supported: false, reason });
  assert.deepEqual(source, snapshot);
}

test('both endpoints must be distinct integer indices into the original path', () => {
  const source = path([[0, 0], [2, 1], [4, 0]]);
  for (const index of [0.5, '1', null, NaN, Infinity]) {
    refuse(source, 'invalid-index', index, 2);
    refuse(source, 'invalid-index', 0, index);
  }
  for (const index of [-1, 3]) {
    refuse(source, 'index-out-of-range', index, 2);
    refuse(source, 'index-out-of-range', 0, index);
  }
  refuse(source, 'invalid-range', 1, 1);
});

test('the input point budget applies before inspection or removal', () => {
  const source = path([[0, 0], [2, 1], [4, 0]]);
  assert.equal(previewPathRangeStraighten(source, 0, 2, { maxPoints: 3 }).supported, true);
  refuse(source, 'point-limit-exceeded', 0, 2, { maxPoints: 2 });
  for (const maxPoints of [1, null, 2.5, '3', Infinity, Number.MAX_SAFE_INTEGER + 1]) {
    refuse(source, 'invalid-point-limit', 0, 2, { maxPoints });
  }
  for (const options of [null, [], 42]) refuse(source, 'invalid-options', 0, 2, options);
  source.points.length = 101;
  Object.defineProperty(source.points, 0, { get() { assert.fail('read over-budget input'); } });
  assert.deepEqual(previewPathRangeStraighten(source, 0, 100),
    { supported: false, reason: 'point-limit-exceeded' });
});

test('refuses bindings, deleted paths, invalid orientation and malformed vertices atomically', () => {
  const source = path([[0, 0], [2, 1], [4, 0]]);
  for (const key of ['startBinding', 'endBinding']) {
    refuse({ ...source, type: 'arrow', [key]: { elementId: 'shape' } }, 'bindings-unsupported');
  }
  refuse({ ...source, type: 'freedraw' }, 'path-type-unsupported');
  refuse({ ...source, type: 'arrow', elbowed: true }, 'path-type-unsupported');
  refuse({ ...source, isDeleted: true }, 'path-deleted');
  refuse({ ...source, points: [source.points[0]] }, 'too-few-points');
  for (const override of [
    { angle: Infinity }, { angle: '0' }, { width: -1 }, { height: NaN }, { x: Infinity }, { y: -Infinity },
    { points: null }, { points: new Array(3) },
  ]) refuse({ ...source, ...override }, 'invalid-geometry');
  for (const index of [0, 1, 2]) {
    for (const bad of [null, [], { x: NaN, y: 4 }, { x: 2, y: Infinity }]) {
      refuse({ ...source, points: source.points.with(index, bad) }, 'invalid-geometry');
    }
  }
  const snapshot = structuredClone(source);
  const uncloneable = { ...source, metadata: () => {} };
  assert.deepEqual(previewPathRangeStraighten(uncloneable, 0, 2),
    { supported: false, reason: 'invalid-geometry' });
  assert.deepEqual(uncloneable.points, snapshot.points);
});

test('refuses overflow in the pivot, a removed scene point, displacement or the new bounds', () => {
  const big = Number.MAX_VALUE;
  const source = path([[0, 0], [2, 1], [4, 0]]);
  refuse({ ...source, x: big, width: big }, 'invalid-geometry');
  refuse(path([[0, 0], [big, 0], [1, 0]], { x: big, width: 0 }), 'invalid-geometry');
  refuse(path([[0, 0], [big, big], [0, 0]], { width: 0, height: 0 }), 'invalid-geometry');
  refuse(path([[-big, 0], [0, 0], [1, 2], [3, 0], [big, 0]], { width: 0 }),
    'invalid-geometry', 1, 3);
});
