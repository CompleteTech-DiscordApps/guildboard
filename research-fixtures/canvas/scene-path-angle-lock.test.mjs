import assert from 'node:assert/strict';
import test from 'node:test';
import { previewPathAngleLock } from './scene-path-angle-lock.mjs';

const quarter = Math.PI / 2;
const radians = degrees => degrees * Math.PI / 180;
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

function segment(overrides = {}) {
  return {
    type: 'line', x: 0, y: 0, width: 10, height: 0, angle: 0,
    points: [{ x: 0, y: 0 }, { x: 10, y: 0 }],
    startBinding: null, endBinding: null, customData: { tags: ['source'] },
    ...overrides,
  };
}

// Reconstruct the scene positions from the returned geometry independently.
function endpoints({ points, x, y, width, height, angle }) {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return points.map(point => {
    const u = point.x - width / 2;
    const v = point.y - height / 2;
    return {
      x: x + width / 2 + (u * c - v * s),
      y: y + height / 2 + (u * s + v * c),
    };
  });
}

function preview(source, drag, expectedSnap) {
  const before = structuredClone({ source, drag });
  const result = previewPathAngleLock(source, drag);
  assert.deepEqual({ source, drag }, before);
  assert.equal(result.supported, true, result.reason);
  assert.equal(result.snap, expectedSnap);
  const { element } = result;
  assert.notEqual(element, source);
  assert.notEqual(element.points, source.points);
  assert.equal(element.angle, source.angle);
  assert.equal(element.points.length, 2);

  const { index, pointer } = drag;
  const anchor = endpoints(source)[1 - index];
  const after = endpoints(element);
  const radius = distance(anchor, pointer);
  const target = expectedSnap === null ? pointer : {
    x: anchor.x + radius * Math.cos(expectedSnap),
    y: anchor.y + radius * Math.sin(expectedSnap),
  };
  assert.ok(distance(after[1 - index], anchor) <= 1e-9, 'opposite endpoint drifted');
  assert.ok(distance(after[index], target) <= 1e-9, 'active endpoint missed target');
  assert.ok(Math.abs(distance(...after) - radius) <= 1e-9, 'radius changed');
  return result;
}

test('both ends of a rotated diagonal snap in scene axes around the opposite end', () => {
  const source = segment({
    x: -31, y: 14, angle: Math.PI / 3, height: 6,
    points: [{ x: 10, y: 0 }, { x: 0, y: 6 }],
  });
  for (const index of [0, 1]) {
    const anchor = endpoints(source)[1 - index];
    const pointer = { x: anchor.x - 12, y: anchor.y + 5 };
    const { element } = preview(source, { index, pointer, step: quarter }, Math.PI);
    element.customData.tags.push('preview');
    assert.deepEqual(source.customData.tags, ['source']);
  }
});

test('dragging either arrow endpoint past the other keeps the tip at index one', () => {
  const arrow = segment({ type: 'arrow', startArrowhead: null, endArrowhead: 'arrow' });
  for (const index of [0, 1]) {
    const pointer = { x: index === 0 ? 25 : -15, y: 3 };
    const { element } = preview(arrow, { index, pointer, step: quarter }, index === 0 ? 0 : Math.PI);
    const [tail, tip] = endpoints(element);
    assert.ok(tip.x < tail.x);
    assert.equal(element.startArrowhead, null);
    assert.equal(element.endArrowhead, 'arrow');
  }
});

test('holding an oblique snap still follows changes in pointer distance', () => {
  const source = segment({ angle: -0.8, x: 20, y: -30 });
  const [anchor] = endpoints(source);
  const step = Math.PI / 6;
  const drag = { index: 1, step, pointer: { x: anchor.x + 8, y: anchor.y + 5 } };
  const first = preview(source, drag, step);
  preview(source, {
    ...drag, pointer: { x: anchor.x + 20, y: anchor.y + 21 },
    previousSnap: first.snap, releaseTolerance: radians(2),
  }, step);
});

function sample(degrees, overrides = {}) {
  const angle = radians(degrees);
  return {
    index: 1, step: quarter, pointer: { x: 10 * Math.cos(angle), y: 10 * Math.sin(angle) },
    ...overrides,
  };
}

test('ties advance in increasing angle, including the seam and a short final sector', () => {
  const source = segment();
  preview(source, sample(45), quarter);
  preview(source, sample(-45), 0);
  preview(source, sample(-1), 0);
  preview(source, sample(1), 0);
  const step = radians(100);
  preview(source, sample(329, { step }), 3 * step);
  preview(source, sample(330, { step }), 0);
  preview(source, sample(185, { step: 2 * Math.PI }), 0);
});

test('previous snap absorbs jitter through the release margin in either direction', () => {
  const source = segment();
  let previousSnap = null;
  for (const [degrees, expected] of [[44, 0], [46, 0], [43, 0], [48, 0], [49, quarter],
    [44, quarter], [41, 0], [-46, 0], [-49, 3 * quarter], [-44, 3 * quarter], [-41, 0]]) {
    const drag = sample(degrees, { previousSnap, releaseTolerance: radians(3) });
    previousSnap = preview(source, drag, expected).snap;
  }
});

test('releasing the modifier clears hysteresis and uses the raw pointer immediately', () => {
  const source = segment();
  const drag = sample(47, { previousSnap: 0, releaseTolerance: radians(5) });
  preview(source, drag, 0);
  const free = preview(source, { ...drag, enabled: false }, null);
  preview(source, { ...drag, previousSnap: free.snap }, quarter);
});

test('a collapsed drag has no direction and a zero-length source can expand', () => {
  preview(segment(), { index: 0, pointer: { x: 10, y: 0 }, step: quarter, previousSnap: 0 }, null);
  const zero = segment({ width: 0, points: [{ x: 0, y: 0 }, { x: 0, y: 0 }] });
  preview(zero, sample(-85), 3 * quarter);
});

function refuse(source, drag, reason) {
  const before = structuredClone({ source, drag });
  assert.deepEqual(previewPathAngleLock(source, drag), { supported: false, reason });
  assert.deepEqual({ source, drag }, before);
}

test('attached, elbowed, curved and multi-point paths cannot enter either mode', () => {
  for (const enabled of [true, false]) {
    const drag = sample(10, { enabled });
    for (const field of ['startBinding', 'endBinding']) {
      refuse(segment({ type: 'arrow', [field]: { elementId: 'shape' } }), drag, 'bindings-unsupported');
    }
    refuse(segment({ boundElements: [{ id: 'text' }] }), drag, 'bindings-unsupported');
    for (const change of [
      { type: 'freedraw' }, { type: 'curve' }, { type: 'arrow', elbowed: true },
      { points: [] }, { points: [{ x: 1, y: 0 }] }, { points: [...segment().points, { x: 3, y: 4 }] },
    ]) refuse(segment(change), drag, 'path-type-unsupported');
  }
});

test('invalid samples and malformed geometry are refused without a partial preview', () => {
  for (const drag of [
    null, [], sample(0, { index: 2 }), sample(0, { index: '0' }), sample(0, { enabled: 1 }),
    sample(0, { pointer: null }), sample(0, { pointer: { x: NaN, y: 1 } }),
    sample(0, { previousSnap: Infinity }), sample(0, { previousSnap: 0.1 }),
    sample(0, { releaseTolerance: -1 }), sample(0, { releaseTolerance: NaN }),
    ...[0, -1, Infinity, NaN, Number.MIN_VALUE, '1'].map(step => sample(0, { step })),
  ]) refuse(segment(), drag, 'invalid-drag');
  for (const source of [
    null, segment({ width: -1 }), segment({ angle: Infinity }), segment({ points: new Array(2) }),
    segment({ points: [{ x: 0, y: 0 }, { x: 1, y: NaN }] }),
  ]) refuse(source, sample(0), 'invalid-geometry');
});

test('finite input can overflow during rotation, subtraction, radius or snapped addition', () => {
  const max = Number.MAX_VALUE;
  refuse(segment({ x: max, width: max }), sample(0), 'invalid-geometry');
  const pointer = { x: max, y: 0 };
  refuse(segment({ x: -max }), sample(0, { pointer }), 'invalid-geometry');
  refuse(segment(), sample(0, { pointer: { x: max, y: max } }), 'invalid-geometry');
  refuse(segment({ x: max / 2 }), sample(0, { pointer: { x: max, y: max / 3 } }), 'invalid-geometry');
});

test('roundoff creates neither a second zero ray nor an extra release boundary', () => {
  const source = segment();
  // Dividing a turn by this step yields 61.00000000000001 in binary64.
  const step = 2 * Math.PI / 61;
  preview(source, sample(-3.1, { step, previousSnap: 0, releaseTolerance: radians(0.2) }), 0);
  preview(source, sample(0, { step: 2 * Math.PI / 5e15 }), 0);
});

test('refuse a finite edit when rebasing would move an endpoint beyond tolerance', () => {
  const source = segment({ x: 1e12, angle: Math.PI / 3 });
  refuse(source, sample(0, { pointer: { x: source.x + 10, y: 4 } }), 'invalid-geometry');
});
