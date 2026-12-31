import assert from 'node:assert/strict';
import test from 'node:test';
import { nearestSceneShapePerimeter } from './scene-shape-perimeter.mjs';

function shape(type, fields = {}) {
  return { type, x: -5, y: -3, width: 10, height: 6, rotationRadians: 0, ...fields };
}

function rotate(point, angle) {
  return { x: Math.cos(angle) * point.x - Math.sin(angle) * point.y,
    y: Math.sin(angle) * point.x + Math.cos(angle) * point.y };
}

function sampledNearest(s, point, count = 200_000) {
  const a = s.width / 2;
  const b = s.height / 2;
  let best = Infinity;
  for (let i = 0; i < count; i++) {
    const t = 2 * Math.PI * i / count;
    let local;
    if (s.type === 'ellipse') local = { x: a * Math.cos(t), y: b * Math.sin(t) };
    else if (s.type === 'diamond') {
      const quadrant = Math.floor(4 * t / (2 * Math.PI));
      const u = (t / (Math.PI / 2)) - quadrant;
      const vertices = [{ x: 0, y: -b }, { x: a, y: 0 }, { x: 0, y: b }, { x: -a, y: 0 }];
      const p = vertices[quadrant];
      const q = vertices[(quadrant + 1) % 4];
      local = { x: p.x + u * (q.x - p.x), y: p.y + u * (q.y - p.y) };
    } else {
      const c = Math.cos(t); const sn = Math.sin(t);
      const scale = Math.min(a / Math.max(Math.abs(c), Number.MIN_VALUE),
        b / Math.max(Math.abs(sn), Number.MIN_VALUE));
      local = { x: scale * c, y: scale * sn };
    }
    const world = rotate(local, s.rotationRadians);
    const dx = s.x + a + world.x - point.x;
    const dy = s.y + b + world.y - point.y;
    best = Math.min(best, Math.hypot(dx, dy));
  }
  return best;
}

test('rectangle interior, exact corner, and center ties return outline previews', () => {
  const s = shape('rectangle');
  const center = nearestSceneShapePerimeter(s, { x: 0, y: 0 });
  assert.equal(center.supported, true);
  assert.equal(center.tie, true);
  assert.deepEqual(center.local, { x: 0, y: -3 });
  assert.deepEqual(center.scene, { x: 0, y: -3 });
  assert.equal(center.distance, 3);

  const corner = nearestSceneShapePerimeter(s, { x: 9, y: 6 });
  assert.deepEqual(corner.local, { x: 5, y: 3 });
  assert.deepEqual(corner.scene, { x: 5, y: 3 });
  assert.equal(corner.distance, 5);
});

test('diamond and rotated rectangle match independently sampled outlines', () => {
  for (const s of [shape('diamond', { rotationRadians: 0.37 }),
    shape('rectangle', { rotationRadians: -1.12, width: 17, height: 4 })]) {
    const point = { x: 8.2, y: -7.1 };
    const actual = nearestSceneShapePerimeter(s, point);
    assert.equal(actual.supported, true);
    assert.ok(Math.abs(actual.distance - sampledNearest(s, point)) < 0.001);
  }
});

test('ellipse center tie and eccentric outline agree with bounded independent sampling', () => {
  const circle = shape('ellipse', { width: 10, height: 10 });
  const center = nearestSceneShapePerimeter(circle, { x: 0, y: 2 });
  assert.equal(center.tie, true);
  assert.deepEqual(center.local, { x: 0, y: -5 });
  assert.equal(center.distance, 5);

  const ellipse = shape('ellipse', { x: 2, y: -8, width: 28, height: 2,
    rotationRadians: 0.61 });
  const point = { x: -6.4, y: 3.7 };
  const actual = nearestSceneShapePerimeter(ellipse, point);
  assert.equal(actual.supported, true);
  assert.ok(Math.abs(actual.distance - sampledNearest(ellipse, point)) < 0.001);
});

test('rotation preserves local nearest point and distance while rotating scene preview', () => {
  const base = shape('diamond', { x: 4, y: -9, width: 12, height: 5 });
  const angle = 0.83;
  const localQuery = { x: 8.1, y: -6.2 };
  const center = { x: base.x + base.width / 2, y: base.y + base.height / 2 };
  const unrotated = nearestSceneShapePerimeter(base, localQuery);
  const rotated = nearestSceneShapePerimeter({ ...base, rotationRadians: angle }, {
    x: center.x + rotate({ x: localQuery.x - center.x, y: localQuery.y - center.y }, angle).x,
    y: center.y + rotate({ x: localQuery.x - center.x, y: localQuery.y - center.y }, angle).y,
  });
  assert.ok(Math.abs(rotated.distance - unrotated.distance) < 1e-10);
  assert.ok(Math.abs(rotated.local.x - unrotated.local.x) < 1e-10);
  assert.ok(Math.abs(rotated.local.y - unrotated.local.y) < 1e-10);
  const expected = rotate(unrotated.local, angle);
  assert.ok(Math.abs(rotated.scene.x - center.x - expected.x) < 1e-10);
  assert.ok(Math.abs(rotated.scene.y - center.y - expected.y) < 1e-10);
});

test('frozen source stays unchanged and each returned preview is detached', () => {
  const s = Object.freeze({ type: 'rectangle', x: 0, y: 0, width: 8, height: 4,
    rotationRadians: 0.2 });
  const point = Object.freeze({ x: 12, y: 1 });
  const before = JSON.stringify([s, point]);
  const first = nearestSceneShapePerimeter(s, point);
  const second = nearestSceneShapePerimeter(s, point);
  assert.equal(JSON.stringify([s, point]), before);
  assert.notStrictEqual(first, second);
  assert.notStrictEqual(first.local, second.local);
  assert.notStrictEqual(first.scene, second.scene);
  first.scene.x = 999;
  assert.notEqual(second.scene.x, 999);
});

test('thin shapes are supported and eccentric ellipses fail explicitly', () => {
  const thin = nearestSceneShapePerimeter(shape('rectangle', { width: 1e-7, height: 12 }),
    { x: 3, y: 1 });
  assert.equal(thin.supported, true);
  assert.ok(Number.isFinite(thin.distance));
  assert.deepEqual(nearestSceneShapePerimeter(shape('ellipse', { width: 1e8, height: 1 }),
    { x: 2, y: 3 }), { supported: false, reason: 'indeterminate-eccentricity' });
});

test('malformed geometry and nonfinite numerical results are explicit', () => {
  assert.deepEqual(nearestSceneShapePerimeter(null, { x: 0, y: 0 }),
    { supported: false, reason: 'invalid-shape' });
  assert.deepEqual(nearestSceneShapePerimeter(shape('rectangle'), { x: Infinity, y: 0 }),
    { supported: false, reason: 'invalid-scene-point' });
  assert.deepEqual(nearestSceneShapePerimeter(shape('line'), { x: 0, y: 0 }),
    { supported: false, reason: 'unsupported-shape' });
});
