import assert from 'node:assert/strict';
import test from 'node:test';
import { estimateViewportScrollReuse } from './scene-viewport-scroll-reuse.mjs';

const rect = (x, y, width, height) => ({ x, y, width, height });
const view = (scrollX, scrollY, width = 8, height = 5, zoom = 1) =>
  ({ scrollX, scrollY, width, height, zoom });

function pan(previous, current, deviceScale = 1) {
  return estimateViewportScrollReuse({ previous, current, deviceScale, sceneUnchanged: true });
}

function fullPaint(width, height) {
  return {
    source: null,
    destination: null,
    exposed: [rect(0, 0, width, height)],
    copiedPixels: 0,
    exposedPixels: width * height,
  };
}

test('a diagonal pan copies matching pixels and paints the shared corner only once', () => {
  const before = Object.freeze(view(-3, 4));
  const after = Object.freeze(view(-1, 3));
  const forward = pan(before, after);
  assert.deepEqual(forward, {
    source: rect(0, 1, 6, 4),
    destination: rect(2, 0, 6, 4),
    exposed: [rect(0, 4, 8, 1), rect(0, 0, 2, 4)],
    copiedPixels: 24,
    exposedPixels: 16,
  });
  assert.deepEqual(pan(after, before), {
    source: forward.destination,
    destination: forward.source,
    exposed: [rect(0, 0, 8, 1), rect(6, 1, 2, 4)],
    copiedPixels: 24,
    exposedPixels: 16,
  });
});

test('unchanged fractional origins reuse the entire rounded backing with no paint', () => {
  const frame = view(1.25, -0.625, 4.25, 2.5);
  assert.deepEqual(pan(frame, frame, 1.5), {
    source: rect(0, 0, 7, 4),
    destination: rect(0, 0, 7, 4),
    exposed: [],
    copiedPixels: 28,
    exposedPixels: 0,
  });
});

test('zoom and device scale convert scene motion to whole device pixels', () => {
  const before = view(0.125, -2, 6, 4, 2);
  assert.deepEqual(pan(before, view(0.625, -2.25, 6, 4, 2), 4), {
    source: rect(0, 2, 20, 14),
    destination: rect(4, 0, 20, 14),
    exposed: [rect(0, 14, 24, 2), rect(0, 0, 4, 14)],
    copiedPixels: 280,
    exposedPixels: 104,
  });
});

test('a fractional device pixel on either axis forces full paint without snapping', () => {
  const before = view(0.125, -2, 6, 4, 2);
  for (const [x, y] of [[0.25, -2], [0.625, -2.125], [0.625 + Number.EPSILON, -2]]) {
    assert.deepEqual(pan(before, view(x, y, 6, 4, 2), 2), fullPaint(12, 8));
  }
});

test('touching and separated viewports have no reusable coverage', () => {
  for (const [x, y] of [[8, 0], [-8, 1], [2, 5], [0, -5], [9, 0], [-2, -6]]) {
    assert.deepEqual(pan(view(0, 0), view(x, y), 2), fullPaint(16, 10));
  }
});

test('only an explicit unchanged scene and matching scales allow a copy', () => {
  const input = { previous: view(0, 0), current: view(1, 0), deviceScale: 2 };
  for (const sceneUnchanged of [false, 1, 'true', null, undefined]) {
    assert.deepEqual(estimateViewportScrollReuse({ ...input, sceneUnchanged }), fullPaint(16, 10));
  }
  assert.deepEqual(estimateViewportScrollReuse(input), fullPaint(16, 10));
  const inherited = Object.assign(Object.create({ sceneUnchanged: true }), input);
  assert.deepEqual(estimateViewportScrollReuse(inherited), fullPaint(16, 10));
  assert.deepEqual(pan(input.previous, { ...input.current, zoom: 2 }, 2), fullPaint(16, 10));
  assert.deepEqual(estimateViewportScrollReuse({
    ...input, sceneUnchanged: true, previousDeviceScale: 1,
  }), fullPaint(16, 10));
});

test('missing, empty or unsafe previous coverage falls back to the current frame', () => {
  for (const previous of [
    null, undefined, {}, view(0, 0, 0, 5), view(0, 0, 8, -1), view(0, 0, Infinity),
    view(0, 0, Number.MAX_SAFE_INTEGER), view(0, NaN), view('0', 0),
  ]) {
    assert.deepEqual(pan(previous, view(0, 0)), fullPaint(8, 5));
  }
});

test('an empty destination has no pixels to copy or expose', () => {
  for (const current of [view(0, 0, 0, 1), view(0, 0, 1, -0)]) {
    assert.deepEqual(pan(view(0, 0), current), {
      source: null, destination: null, exposed: [], copiedPixels: 0, exposedPixels: 0,
    });
  }
});

test('a fraction lost in scroll subtraction cannot turn into an integer pan', () => {
  const first = view(2 ** -55, 0);
  const second = view(1, 0);
  assert.deepEqual(pan(first, second), fullPaint(8, 5));
  assert.deepEqual(pan(second, first), fullPaint(8, 5));
});

test('unsafe arithmetic and underflow never produce reusable coordinates', () => {
  const max = Number.MAX_VALUE;
  assert.deepEqual(pan(view(-max, 0), view(max, 0)), fullPaint(8, 5));
  assert.deepEqual(pan(view(0, 0, 8, 5, max), view(1, 1, 8, 5, max), 2), fullPaint(16, 10));
  for (const zoom of [0, -1, NaN, Infinity]) {
    const frame = view(0, 0, 8, 5, zoom);
    assert.deepEqual(pan(frame, frame), fullPaint(8, 5));
  }
  assert.deepEqual(pan(view(0, 0), view(Number.MIN_VALUE, 0), 0.5), fullPaint(4, 3));
  assert.deepEqual(pan(view(0, 0), view(0, Infinity)), fullPaint(8, 5));
});

test('rejects unrepresentable destination dimensions or area even on full paint', () => {
  const max = Number.MAX_SAFE_INTEGER;
  for (const [width, height, scale] of [
    [1, 1, 0], [1, 1, NaN], [1, 1, Infinity], [-1, 1, 1], [1, NaN, 1], ['8', 1, 1],
    [max, 1, 2], [max, 2, 1], [Number.MAX_VALUE, 1, 2], [Number.MIN_VALUE, 1, 0.5],
  ]) {
    assert.throws(() => pan(null, view(0, 0, width, height), scale), RangeError);
  }
  const result = pan(view(0, 0, max, 1), view(1, 0, max, 1));
  assert.deepEqual(result.destination, rect(1, 0, max - 1, 1));
  assert.equal(result.copiedPixels, max - 1);
  assert.equal(result.exposedPixels, 1);
});

function inside({ x, y, width, height }, px, py) {
  return px >= x && px < x + width && py >= y && py < y + height;
}

// For these unit-scale trials the previous frame starts at scroll (0, 0).
function assertPartition(previous, current) {
  const { width, height, scrollX: dx, scrollY: dy } = current;
  const { source, destination, exposed, copiedPixels, exposedPixels } = pan(previous, current);
  const copied = destination ? destination.width * destination.height : 0;
  const painted = exposed.reduce((sum, strip) => sum + strip.width * strip.height, 0);
  assert.equal(copied, copiedPixels);
  assert.equal(painted, exposedPixels);
  assert.equal(copied + painted, width * height);
  assert.equal(source === null, destination === null);
  if (destination) {
    assert.deepEqual(source, rect(destination.x - dx, destination.y - dy,
      destination.width, destination.height));
  }
  for (const region of destination ? [destination, ...exposed] : exposed) {
    assert.ok(Object.values(region).every(Number.isSafeInteger));
    assert.ok(region.width > 0 && region.height > 0 && region.x >= 0 && region.y >= 0);
    assert.ok(region.x + region.width <= width && region.y + region.height <= height);
  }

  // Map each destination pixel back independently, without intersecting rectangles.
  const oldBounds = rect(0, 0, previous.width, previous.height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const hasSource = inside(oldBounds, x - dx, y - dy);
      assert.equal(Boolean(destination && inside(destination, x, y)), hasSource);
      assert.equal(exposed.filter(strip => inside(strip, x, y)).length, hasSource ? 0 : 1);
    }
  }
}

test('each destination pixel has exactly one correct source or one paint strip', () => {
  const sizes = [[1, 1], [4, 3], [2, 5]];
  for (const [oldWidth, oldHeight] of sizes) {
    const previous = view(0, 0, oldWidth, oldHeight);
    for (const [width, height] of sizes) {
      for (let dy = -oldHeight; dy <= height; dy += 1) {
        for (let dx = -oldWidth; dx <= width; dx += 1) {
          assertPartition(previous, view(dx, dy, width, height));
        }
      }
    }
  }
});
