import assert from 'node:assert/strict';
import test from 'node:test';
import { previewTransformOrigin } from './transform-origin-preview.mjs';

const corners = [{ x: -2, y: 1 }, { x: 5, y: 1 }, { x: 5, y: 4 }, { x: -2, y: 4 }];
const transform = { a: 1.5, b: 0.25, c: -0.5, d: 2, tx: 3, ty: -4 };

// Expanded homogeneous-matrix reference, deliberately independent of the
// production helper's origin-adjustment expression.
function reference(points, origin, matrix) {
  return points.map(({ x, y }) => {
    const localX = x - origin.x;
    const localY = y - origin.y;
    return [
      origin.x + matrix.a * localX + matrix.c * localY + matrix.tx,
      origin.y + matrix.b * localX + matrix.d * localY + matrix.ty,
    ];
  });
}

function assertPointsClose(actual, expected) {
  assert.equal(actual.length, expected.length);
  actual.forEach((p, i) => {
    assert.ok(Math.abs(p.x - expected[i][0]) < 1e-10);
    assert.ok(Math.abs(p.y - expected[i][1]) < 1e-10);
  });
}

test('re-origining preserves every board coordinate and previews later rotation', () => {
  const oldOrigin = { x: 1, y: -3 };
  const newOrigin = { x: 8, y: 9 };
  const result = previewTransformOrigin({ corners, oldOrigin, newOrigin, transform,
    rotationRadians: Math.PI / 3 });
  assert.equal(result.supported, true);
  const before = reference(corners, oldOrigin, transform);
  assertPointsClose(result.boardCorners, before);
  assertPointsClose(result.afterOriginChange, before);
  assertPointsClose(result.afterOriginChange, reference(corners, newOrigin, result.transform));
  const rotated = before.map(([x, y]) => [
    newOrigin.x + Math.cos(Math.PI / 3) * (x - newOrigin.x) - Math.sin(Math.PI / 3) * (y - newOrigin.y),
    newOrigin.y + Math.sin(Math.PI / 3) * (x - newOrigin.x) + Math.cos(Math.PI / 3) * (y - newOrigin.y),
  ]);
  assertPointsClose(result.rotatedCorners, rotated);
});

test('mirrored and nonuniform scales preserve coordinates with off-object origins', () => {
  for (const matrix of [
    { a: -2, b: 0, c: 0, d: 0.5, tx: -7, ty: 2 },
    { a: 3, b: 0, c: 0, d: 0.25, tx: 1, ty: -9 },
  ]) {
    const oldOrigin = { x: -10, y: 12 };
    const newOrigin = { x: 40, y: -30 };
    const result = previewTransformOrigin({ corners, oldOrigin, newOrigin, transform: matrix });
    assert.equal(result.supported, true);
    assertPointsClose(result.afterOriginChange, reference(corners, oldOrigin, matrix));
  }
});

test('repeated origin changes and identity transforms retain the same geometry', () => {
  const identity = { a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 };
  const first = previewTransformOrigin({ corners, oldOrigin: { x: 0, y: 0 },
    newOrigin: { x: 3, y: 7 }, transform: identity });
  const second = previewTransformOrigin({ corners, oldOrigin: { x: 3, y: 7 },
    newOrigin: { x: -9, y: 2 }, transform: first.transform });
  assertPointsClose(first.afterOriginChange, reference(corners, { x: 0, y: 0 }, identity));
  assertPointsClose(second.afterOriginChange, first.afterOriginChange.map(p => [p.x, p.y]));
  assert.deepEqual(first.transform, identity);
});

test('overflow and malformed inputs fail without partial coordinates', () => {
  const result = previewTransformOrigin({ corners: [{ x: Number.MAX_VALUE, y: 0 }],
    oldOrigin: { x: -Number.MAX_VALUE, y: 0 }, newOrigin: { x: 0, y: 0 }, transform });
  assert.deepEqual(result, { supported: false, reason: 'nonfinite-result' });
  assert.equal(previewTransformOrigin({ corners: [], oldOrigin: { x: 0, y: 0 },
    newOrigin: { x: 0, y: 0 }, transform }).reason, 'invalid-corners');
  assert.equal(previewTransformOrigin({ corners, oldOrigin: { x: 0, y: 0 },
    newOrigin: { x: 0, y: 0 }, transform: { ...transform, a: Infinity } }).reason, 'invalid-transform');
  assert.equal(previewTransformOrigin({ corners, oldOrigin: { x: 0, y: 0 },
    newOrigin: { x: 0, y: 0 }, transform, rotationRadians: NaN }).reason, 'invalid-rotation');
});
