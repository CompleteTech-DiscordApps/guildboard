import assert from 'node:assert/strict';
import test from 'node:test';
import { previewScenePathJoin } from './scene-path-join-preview.mjs';

function path(id, points, overrides = {}) {
  const xs = points.map(({ x }) => x);
  const ys = points.map(({ y }) => y);
  return {
    id, type: 'line', x: Math.min(...xs), y: Math.min(...ys),
    width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys), angle: 0,
    points: points.map(({ x, y }) => ({ x: x - Math.min(...xs), y: y - Math.min(...ys) })),
    startBinding: null, endBinding: null, strokeColor: '#222', strokeWidth: 2,
    customData: { retained: id },
    ...overrides,
  };
}

function scenePoints(element) {
  const px = element.x + element.width / 2;
  const py = element.y + element.height / 2;
  const c = Math.cos(element.angle);
  const s = Math.sin(element.angle);
  return element.points.map(({ x, y }) => ({
    x: px + c * (element.x + x - px) - s * (element.y + y - py),
    y: py + s * (element.x + x - px) + c * (element.y + y - py),
  }));
}

function closePoints(actual, expected) {
  assert.equal(actual.length, expected.length);
  actual.forEach((p, i) => {
    assert.ok(Math.abs(p.x - expected[i].x) < 1e-9, `x ${i}: ${p.x} != ${expected[i].x}`);
    assert.ok(Math.abs(p.y - expected[i].y) < 1e-9, `y ${i}: ${p.y} != ${expected[i].y}`);
  });
}

function rotatedPath(id, start, localPoints, angle) {
  const width = Math.max(...localPoints.map(({ x }) => x));
  const height = Math.max(...localPoints.map(({ y }) => y));
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const offset = { x: -width / 2, y: -height / 2 };
  const pivot = {
    x: start.x - c * offset.x + s * offset.y,
    y: start.y - s * offset.x - c * offset.y,
  };
  return {
    ...path(id, localPoints),
    x: pivot.x - width / 2,
    y: pivot.y - height / 2,
    width, height, angle,
  };
}

test('joins each nominated endpoint combination and preserves all interior vertices', () => {
  const a = path('a', [{ x: 0, y: 0 }, { x: 2, y: 1 }, { x: 4, y: 0 }]);
  for (const firstEndpoint of ['start', 'end']) {
    for (const secondEndpoint of ['start', 'end']) {
      const anchor = firstEndpoint === 'start' ? { x: 0, y: 0 } : { x: 4, y: 0 };
      const secondRun = [anchor, { x: anchor.x + 2, y: 1 }, { x: anchor.x + 4, y: 0 }];
      const b = path('b', secondEndpoint === 'start' ? secondRun : [...secondRun].reverse());
      const expected = [
        ...(firstEndpoint === 'start' ? [{ x: 4, y: 0 }, { x: 2, y: 1 }, { x: 0, y: 0 }] :
          [{ x: 0, y: 0 }, { x: 2, y: 1 }, { x: 4, y: 0 }]),
        ...secondRun.slice(1),
      ];
      const result = previewScenePathJoin(a, b, { firstEndpoint, secondEndpoint, tolerance: 0 });
      assert.equal(result.supported, true, `${firstEndpoint}/${secondEndpoint}`);
      closePoints(scenePoints(result.element), expected);
      assert.equal(result.gap, 0);
    }
  }
});

test('resolves different rotations and pivots independently and reports a tolerated gap', () => {
  const a = rotatedPath('a', { x: 10, y: 2 }, [{ x: 0, y: 0 }, { x: 3, y: 0 }, { x: 6, y: 0 }], Math.PI / 5);
  const join = scenePoints(a).at(-1);
  const b = rotatedPath('b', join, [{ x: 0, y: 0 }, { x: 3, y: 1 }, { x: 6, y: 0 }], -Math.PI / 3);
  const beforeA = scenePoints(a);
  const beforeB = scenePoints(b);
  const movedB = rotatedPath('b-near', { x: join.x + 0.03, y: join.y + 0.04 },
    [{ x: 0, y: 0 }, { x: 3, y: 1 }, { x: 6, y: 0 }], b.angle);
  const result = previewScenePathJoin(a, movedB, { tolerance: 0.1 });
  assert.equal(result.supported, true);
  assert.ok(Math.abs(result.gap - 0.05) < 1e-9);
  closePoints(scenePoints(result.element).slice(0, beforeA.length), beforeA);
  closePoints(scenePoints(result.element).slice(-beforeB.length), scenePoints(movedB));
});

test('refuses an over-tolerance near miss while exposing its measured gap', () => {
  const a = path('a', [{ x: 0, y: 0 }, { x: 2, y: 0 }]);
  const b = path('b', [{ x: 2.3, y: 0.4 }, { x: 5, y: 1 }]);
  const result = previewScenePathJoin(a, b, { tolerance: 0.4 });
  assert.equal(result.reason, 'gap-exceeds-tolerance');
  assert.ok(Math.abs(result.gap - 0.5) < 1e-9);
  assert.equal(result.tolerance, 0.4);
});

test('collapses one exact shared endpoint and keeps both near endpoints when distinct', () => {
  const a = path('a', [{ x: 0, y: 0 }, { x: 2, y: 0 }]);
  const shared = path('b', [{ x: 2, y: 0 }, { x: 3, y: 1 }]);
  const exact = previewScenePathJoin(a, shared, { tolerance: 0 });
  assert.equal(exact.element.points.length, 3);
  const near = previewScenePathJoin(a, path('c', [{ x: 2.01, y: 0 }, { x: 3, y: 1 }]), { tolerance: 0.02 });
  assert.equal(near.element.points.length, 4);
});

test('refuses attached, incompatible, self, degenerate and excessive drafts', () => {
  const a = path('a', [{ x: 0, y: 0 }, { x: 2, y: 0 }]);
  const b = path('b', [{ x: 2, y: 0 }, { x: 4, y: 0 }]);
  assert.equal(previewScenePathJoin(a, a, { tolerance: 0 }).reason, 'self-join');
  assert.equal(previewScenePathJoin({ ...a, startBinding: { elementId: 'x' } }, b, { tolerance: 0 }).reason, 'bindings-unsupported');
  assert.equal(previewScenePathJoin(a, { ...b, strokeWidth: 3 }, { tolerance: 0 }).reason, 'incompatible-style');
  assert.equal(previewScenePathJoin(path('d', [{ x: 1, y: 1 }, { x: 1, y: 1 }]), b, { tolerance: 2 }).reason, 'degenerate-path');
  assert.equal(previewScenePathJoin(a, b, { tolerance: 0, maxPoints: 2 }).reason, 'point-limit-exceeded');
  assert.equal(previewScenePathJoin(a, b, { tolerance: -1 }).reason, 'invalid-tolerance');
  assert.equal(previewScenePathJoin(a, b, { tolerance: 0, firstEndpoint: 'middle' }).reason, 'invalid-endpoint');
});

test('leaves frozen inputs untouched and returns a detached preview', () => {
  const a = path('a', [{ x: 0, y: 0 }, { x: 2, y: 0 }]);
  const b = path('b', [{ x: 2, y: 0 }, { x: 4, y: 1 }]);
  const snapshotA = structuredClone(a);
  const snapshotB = structuredClone(b);
  const deepFreeze = (value) => {
    if (value && typeof value === 'object') {
      Object.values(value).forEach(deepFreeze);
      Object.freeze(value);
    }
    return value;
  };
  deepFreeze(a);
  deepFreeze(b);
  const result = previewScenePathJoin(a, b, { tolerance: 0 });
  assert.equal(result.supported, true);
  assert.deepEqual(a, snapshotA);
  assert.deepEqual(b, snapshotB);
  assert.notEqual(result.element, a);
  assert.notEqual(result.element.points, a.points);
  assert.notEqual(result.element.customData, a.customData);
});
