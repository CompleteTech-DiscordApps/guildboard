import assert from 'node:assert/strict';
import test from 'node:test';
import { computeVisibleImagePixels } from './scene-image-visible-pixels.mjs';

const image = { width: 4, height: 2 };
const available = { x: 10.25, y: -4.5, width: 4, height: 2 };
const fullViewport = { x: 10.25, y: -4.5, width: 4, height: 2 };

function visible(options) {
  const result = computeVisibleImagePixels(options);
  assert.equal(result.ok, true, result.error);
  return result;
}

test('full visibility returns the complete source image', () => {
  const result = visible({ image, available, maxScale: 1, viewport: fullViewport });
  assert.deepEqual(result.sourceRect, { x: 0, y: 0, width: 4, height: 2 });
  assert.equal(result.visible, true);
});

test('fractional placement clips before rounding source pixels conservatively', () => {
  const result = visible({
    image: { width: 10, height: 6 },
    available: { x: 2.25, y: 3.5, width: 5, height: 3 },
    maxScale: 0.5,
    viewport: { x: 3.01, y: 4.01, width: 1.02, height: 1.02 },
  });
  assert.deepEqual(result.sourceRect, { x: 1, y: 1, width: 3, height: 3 });
});

test('a ninety-degree turn is inverse-mapped about the placement center', () => {
  const result = visible({
    image,
    available,
    maxScale: 1,
    rotation: Math.PI / 2,
    viewport: { x: 11.25, y: -5.5, width: 2, height: 4 },
  });
  assert.deepEqual(result.sourceRect, { x: 0, y: 0, width: 4, height: 2 });
});

test('a tiny positive sliver stays visible and selects at least one pixel', () => {
  const result = visible({
    image: { width: 100, height: 10 },
    available: { x: 0, y: 0, width: 100, height: 10 },
    maxScale: 1,
    viewport: { x: 99.999999, y: 4, width: 0.000001, height: 2 },
  });
  assert.equal(result.visible, true);
  assert.ok(result.sourceRect.width >= 1);
  assert.equal(result.sourceRect.x + result.sourceRect.width, 100);
});

test('touching boundaries have no area, including a rotated AABB false positive', () => {
  const touching = visible({
    image: { width: 2, height: 2 },
    available: { x: -1, y: -1, width: 2, height: 2 },
    maxScale: 1,
    viewport: { x: 1, y: -1, width: 1, height: 2 },
  });
  assert.deepEqual(touching, {
    ok: true, visible: false, sourceRect: null,
    placement: { x: -1, y: -1, width: 2, height: 2, scale: 1 },
  });

  const hidden = visible({
    image: { width: 2, height: 2 },
    available: { x: -1, y: -1, width: 2, height: 2 },
    maxScale: 1,
    rotation: Math.PI / 4,
    viewport: { x: -1.4, y: -1.4, width: 0.2, height: 0.2 },
  });
  assert.equal(hidden.visible, false);
  assert.equal(hidden.sourceRect, null);
});

test('small cases agree with independent forward-mapped source point checks', () => {
  const cases = [
    { available: { x: 0.25, y: -1.5, width: 8, height: 4 }, viewport: { x: 1, y: -1, width: 2, height: 1 }, rotation: 0.31 },
    { available: { x: -3.5, y: 2.25, width: 8, height: 4 }, viewport: { x: -3, y: 2, width: 1.5, height: 3 }, rotation: -0.72 },
    { available: { x: 8.125, y: 4.25, width: 8, height: 4 }, viewport: { x: 11, y: 4, width: 2, height: 3 }, rotation: 1.2 },
  ];
  for (const scenario of cases) {
    const result = visible({ image: { width: 8, height: 4 }, maxScale: 1, ...scenario });
    const rect = result.sourceRect;
    for (let iy = 0; iy < 80; iy += 1) {
      for (let ix = 0; ix < 160; ix += 1) {
        const px = (ix + 0.5) / 20;
        const py = (iy + 0.5) / 20;
        const sceneX = scenario.available.x + px;
        const sceneY = scenario.available.y + py;
        const cx = scenario.available.x + 4;
        const cy = scenario.available.y + 2;
        const dx = sceneX - cx;
        const dy = sceneY - cy;
        const turnedX = cx + dx * Math.cos(scenario.rotation) - dy * Math.sin(scenario.rotation);
        const turnedY = cy + dx * Math.sin(scenario.rotation) + dy * Math.cos(scenario.rotation);
        const inside = turnedX >= scenario.viewport.x && turnedX <= scenario.viewport.x + scenario.viewport.width &&
          turnedY >= scenario.viewport.y && turnedY <= scenario.viewport.y + scenario.viewport.height;
        if (inside) {
          assert.ok(rect, 'intersecting source sample must produce a rectangle');
          assert.ok(px >= rect.x - 1e-12 && px <= rect.x + rect.width + 1e-12);
          assert.ok(py >= rect.y - 1e-12 && py <= rect.y + rect.height + 1e-12);
        }
      }
    }
  }
});

test('malformed viewport and rotation are rejected without touching image data', () => {
  const base = { image, available, maxScale: 1 };
  assert.equal(computeVisibleImagePixels({ ...base, viewport: null }).error, 'INVALID_VIEWPORT');
  assert.equal(computeVisibleImagePixels({ ...base, viewport: { x: 0, y: 0, width: -1, height: 1 } }).error, 'INVALID_VIEWPORT');
  assert.equal(computeVisibleImagePixels({ ...base, viewport: fullViewport, rotation: Infinity }).error, 'INVALID_ROTATION');
});
