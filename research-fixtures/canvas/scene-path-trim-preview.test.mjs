import assert from 'node:assert/strict';
import test from 'node:test';
import { previewPathReversal } from './path-reversal.mjs';
import { previewScenePathTrim } from './scene-path-trim-preview.mjs';

function path(vertices = [[0, 0], [3, 0], [3, 6], [10, 6]], overrides = {}) {
  return {
    id: 'sample', type: 'line', x: 10, y: 20, angle: 0,
    width: Math.max(...vertices.map(([x]) => x)),
    height: Math.max(...vertices.map(([, y]) => y)),
    points: vertices.map(([x, y]) => ({ x, y })),
    startBinding: null, endBinding: null,
    ...overrides,
  };
}

// Reconstruct world coordinates from the serialized box, independently of the trim.
function scene(element) {
  const cx = element.x + element.width / 2;
  const cy = element.y + element.height / 2;
  const c = Math.cos(element.angle);
  const s = Math.sin(element.angle);
  return element.points.map(({ x, y }) => [
    cx + c * (element.x + x - cx) - s * (element.y + y - cy),
    cy + s * (element.x + x - cx) + c * (element.y + y - cy),
  ]);
}

function closePoints(actual, expected, tolerance = 1e-9) {
  assert.equal(actual.length, expected.length);
  for (const [i, [x, y]] of actual.entries()) {
    assert.ok(Math.abs(x - expected[i][0]) < tolerance, 'x at vertex ' + i);
    assert.ok(Math.abs(y - expected[i][1]) < tolerance, 'y at vertex ' + i);
  }
}

function trim(element, start, end, options) {
  const result = previewScenePathTrim(element, start, end, options);
  assert.equal(result.supported, true, result.reason);
  return result.element;
}

function refused(element, start, end, reason, options) {
  assert.deepEqual(previewScenePathTrim(element, start, end, options), { supported: false, reason });
}

test('exact cuts keep each boundary vertex once, including runs of equal points', () => {
  const source = path([[0, 0], [3, 0], [3, 0], [3, 6], [3, 6], [10, 6]]);
  const result = trim(source, 3, 7);
  assert.deepEqual(scene(result), [[13, 20], [13, 26]]);
  assert.deepEqual([result.x, result.y, result.width, result.height], [13, 20, 0, 6]);

  source.angle = -0.73;
  const before = scene(source);
  closePoints(scene(trim(source, 3, 7)), [before[1], before[3]]);
});

test('distances measured directly between rotated scene vertices also cut at the corner', () => {
  const source = path(undefined, { angle: Math.PI / 4 });
  const [a, b, c, d] = scene(source);
  const start = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const end = Math.hypot(d[0] - c[0], d[1] - c[1]);
  closePoints(scene(trim(source, start, end)), [b, c]);
  closePoints(scene(trim(source, 3, 7)), [b, c]);
});

test('a sum of diagonal lengths lands exactly on a vertex or consumes the path', () => {
  const source = path([[0, 0], [2, 1], [7, 4], [41, 10]], { x: 0, y: 0 });
  const toCorner = Math.hypot(2, 1) + Math.hypot(5, 3);
  closePoints(scene(trim(source, toCorner, 0)), [[7, 4], [41, 10]]);
  const reversed = previewPathReversal(source).element;
  closePoints(scene(trim(reversed, 0, toCorner)), [[41, 10], [7, 4]]);

  const diagonal = path([[0, 0], [1, 1], [4, 4], [12, 10]], { x: 0, y: 0 });
  const total = Math.hypot(1, 1) + Math.hypot(3, 3) + 10;
  refused(diagonal, total, 0, 'trim-consumes-path');
  refused(previewPathReversal(diagonal).element, 0, total, 'trim-consumes-path');
});

test('walks past short and zero-length edges from both ends, retaining interior repeats', () => {
  const source = path([
    [0, 0], [0, 0], [1, 0], [1, 0], [1, 2], [1, 2], [7, 2], [7, 1], [8, 1], [8, 1],
  ]);
  const result = trim(source, 2, 3.5);
  closePoints(scene(result), [[11, 21], [11, 22], [11, 22], [15.5, 22]]);
  assert.deepEqual([result.x, result.y, result.width, result.height], [11, 21, 4.5, 1]);
});

test('both ends can land inside the same original segment', () => {
  const source = path([[0, 0], [1, 0], [7, 8], [8, 8]]);
  closePoints(scene(trim(source, 3.5, 6)), [[12.5, 22], [14, 24]]);
  closePoints(scene(trim(path([[3, 0], [0, 4]]), 1, 2)), [[12.4, 20.8], [11.2, 22.4]]);
});

test('short positive segments remain measurable without a fixed scene-unit threshold', () => {
  const source = path([[0, 0], [2e-200, 0], [2e-200, 0], [6e-200, 0]], { x: 0, y: 0 });
  closePoints(scene(trim(source, 3e-200, 1e-200)), [[3e-200, 0], [5e-200, 0]], 1e-213);
});

test('uses the original pivot for offset local samples and normalizes the surviving box', () => {
  const source = path([[-4, 2], [2, 2], [2, -6]], { width: 12, height: 10, angle: 0.44 });
  const expected = path([[-1, 2], [2, 2], [2, -2]], { width: 12, height: 10, angle: 0.44 });
  const result = trim(source, 3, 4);
  closePoints(scene(result), scene(expected));
  closePoints(result.points.map(({ x, y }) => [x, y]), [[0, 4], [3, 4], [3, 0]]);
  closePoints([[result.width, result.height]], [[3, 4]]);
});

test('a rotated arrow changes pivot without moving retained vertices or sharing metadata', () => {
  const source = path(undefined, {
    type: 'arrow', angle: Math.PI / 2, startArrowhead: 'dot', endArrowhead: 'triangle',
    groupIds: ['group'], customData: { style: { tags: ['original'] } },
  });
  const before = structuredClone(source);
  const result = trim(source, 1, 4);
  closePoints(scene(result), [[18, 19], [18, 21], [12, 21], [12, 24]]);
  closePoints([[result.x, result.y], [result.width, result.height]], [[12.5, 18.5], [5, 6]]);
  closePoints(result.points.map(({ x, y }) => [x, y]), [[0, 0], [2, 0], [2, 6], [5, 6]]);
  for (const key of ['id', 'type', 'angle', 'startBinding', 'endBinding', 'startArrowhead',
    'endArrowhead', 'groupIds', 'customData']) {
    assert.deepEqual(result[key], before[key]);
  }
  result.groupIds.push('preview');
  result.customData.style.tags[0] = 'changed';
  result.points[1].x = -1;
  assert.deepEqual(source, before);
  source.points[2].y = 100;
  source.customData.style.tags.push('source');
  assert.deepEqual(result.customData.style.tags, ['changed']);
  closePoints([scene(result)[2]], [[12, 21]]);
});

test('zero trim returns a detached exact copy, and a one-sided cut leaves the other end in place', () => {
  const source = path([[0, 0], [0, 0], [3, 0], [3, 6]], { angle: 0.37, customData: { tags: [] } });
  const copy = trim(source, 0, 0);
  assert.deepEqual(copy, source);
  assert.notEqual(copy, source);
  assert.notEqual(copy.points, source.points);
  assert.notEqual(copy.points[0], source.points[0]);
  assert.notEqual(copy.customData.tags, source.customData.tags);
  const before = scene(source);
  closePoints(scene(trim(source, 0, 6)), before.slice(0, 3));
  closePoints(scene(trim(source, 3, 0)), before.slice(2));
});

test('reversing a rotated path and swapping the cuts reverses the same scene vertices', () => {
  const source = path([[9, 3], [5, 0], [5, 0], [5, 12], [0, 12], [0, 10]], {
    type: 'arrow', angle: -0.61, x: -31, y: 17, startArrowhead: 'dot', endArrowhead: 'arrow',
  });
  const reversed = previewPathReversal(source).element;
  for (const [start, end] of [[0, 3], [5, 2], [2.5, 6], [8, 9]]) {
    const forward = trim(source, start, end);
    const backward = trim(reversed, end, start);
    closePoints(scene(backward), scene(forward).reverse());
    assert.equal(backward.startArrowhead, forward.endArrowhead);
    assert.equal(backward.endArrowhead, forward.startArrowhead);
  }
});

test('meeting or crossing cuts and wholly repeated paths have no partial result', () => {
  const source = path(undefined, { angle: 0.87 });
  const snapshot = structuredClone(source);
  for (const [start, end] of [[16, 0], [0, 17], [3, 13], [5, 11], [6, 12], [14, 10]]) {
    refused(source, start, end, 'trim-consumes-path');
  }
  refused(path([[1, 1], [1, 1], [1, 1]]), 0, 0, 'degenerate-path');
  assert.deepEqual(source, snapshot);
});

test('refuses bound ends, unsupported types and invalid distances even for no-op previews', () => {
  for (const key of ['startBinding', 'endBinding']) {
    const source = path(undefined, { type: 'arrow', [key]: { elementId: 'target' } });
    const snapshot = structuredClone(source);
    refused(source, 0, 0, 'bindings-unsupported');
    refused(source, 2, 3, 'bindings-unsupported');
    assert.deepEqual(source, snapshot);
  }
  refused(path(undefined, { type: 'freedraw' }), 0, 0, 'path-type-unsupported');
  for (const value of [-1, NaN, Infinity, -Infinity, null, undefined, '2']) {
    refused(path(), value, 0, 'invalid-trim-distance');
    refused(path(), 0, value, 'invalid-trim-distance');
  }
});

test('rejects malformed or overflowing geometry and metadata that cannot be detached', () => {
  refused(null, 0, 0, 'invalid-geometry');
  refused(path([[0, 0]]), 0, 0, 'too-few-points');
  for (const fields of [
    { points: null }, { points: new Array(2) }, { points: [null, { x: 1, y: 1 }] },
    { points: [{ x: 1, y: NaN }, { x: 2, y: 2 }] }, { angle: Infinity }, { width: -1 },
    { height: -1 }, { x: NaN }, { y: '1' }, { x: Number.MAX_VALUE, width: Number.MAX_VALUE },
    { points: [{ x: -1e308, y: 0 }, { x: 1e308, y: 0 }] },
    { x: Number.MAX_VALUE, width: 0, height: 0, points: [{ x: 0, y: 0 }, { x: 1, y: 0 }] },
    { customData: { callback() {} } },
  ]) {
    refused(path(undefined, fields), 0, 0, 'invalid-geometry');
    refused(path(undefined, fields), 1, 0, 'invalid-geometry');
  }
});

test('enforces the point budget before reading vertices or cloning, even for zero trim', () => {
  for (const options of [null, 1, []]) refused(path(), 0, 0, 'invalid-options', options);
  for (const maxPoints of [1, 2.5, NaN, Infinity, '4']) {
    refused(path(), 0, 0, 'invalid-point-limit', { maxPoints });
  }
  trim(path(), 1, 2, { maxPoints: 4 });
  refused(path(), 1, 2, 'point-limit-exceeded', { maxPoints: 3 });
  const points = new Array(101);
  Object.defineProperty(points, 0, { enumerable: true, get() { assert.fail('read beyond budget'); } });
  refused(path(undefined, { points }), 0, 0, 'point-limit-exceeded');
  refused(path(undefined, { points }), 1, 0, 'point-limit-exceeded', { maxPoints: 1000 });
  const atLimit = path(Array.from({ length: 100 }, (_, i) => [i, 0]));
  closePoints(scene(trim(atLimit, 49, 49)), [[59, 20], [60, 20]]);
});
