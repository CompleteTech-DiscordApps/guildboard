import assert from 'node:assert/strict';
import test from 'node:test';
import { beginSceneDragViewportShift } from './scene-drag-viewport-shift.mjs';

const id = (tail) => `00000000-0000-4000-8000-${tail.padStart(12, '0')}`;
const scene = () => [
  { id: id('1'), x: 10, y: 20, width: 12, height: 14 },
  { id: id('2'), x: -5, y: 40, width: 8, height: 9 },
  { id: id('3'), x: 100, y: 100, width: 4, height: 5 },
];
const view = (scrollX = 0, scrollY = 0, zoom = 1) => ({ scrollX, scrollY, zoom });
const offset = (x = 100, y = 50) => ({ x, y });
const observation = (sequence, point, viewport, editorOffset) => ({
  sequence,
  sample: {
    x: editorOffset.x + (point.x + viewport.scrollX) * viewport.zoom,
    y: editorOffset.y + (point.y + viewport.scrollY) * viewport.zoom,
  },
  viewport,
  editorOffset,
});

test('fixed pointer during auto-scroll translates by the viewport scroll change and reports screen drift', () => {
  const original = scene();
  const initial = observation(1, { x: 4, y: 8 }, view(), offset());
  const drag = beginSceneDragViewportShift(original, [id('1')], initial);
  const fixedClientSample = { ...initial.sample };
  const moved = drag.preview({ sequence: 2, sample: fixedClientSample, viewport: view(20, -5), editorOffset: offset() });

  assert.equal(moved.complete, true);
  assert.deepEqual([moved.scene[0].x, moved.scene[0].y], [-10, 25]);
  assert.deepEqual(moved.diagnostic.expectedScreenPosition, { x: 124, y: 53 });
  assert.deepEqual(moved.diagnostic.drift, { x: -20, y: 5 });
  assert.deepEqual([original[0].x, original[0].y], [10, 20]);
});

test('moving iframe origin and fractional offsets use the current observation', () => {
  const initial = observation(10, { x: 6.25, y: -2.5 }, view(3, 1, 1.25), offset(100.5, 50.25));
  const drag = beginSceneDragViewportShift(scene(), [id('1')], initial);
  const nextView = view(3, 1, 1.25);
  const nextOffset = offset(117.75, 42.5);
  const next = observation(11, { x: 6.25, y: -2.5 }, nextView, nextOffset);
  const moved = drag.preview(next);

  assert.deepEqual(moved.scene[0], { ...scene()[0], x: 10, y: 20 });
  assert.deepEqual(moved.diagnostic.expectedScreenPosition, {
    x: 129.3125,
    y: 40.625,
  });
  assert.deepEqual(moved.diagnostic.drift, { x: 0, y: 0 });
});

test('simultaneous zoom and pointer motion is projected through the matching viewport snapshot', () => {
  const drag = beginSceneDragViewportShift(scene(), [id('1')],
    observation(3, { x: 4, y: 8 }, view(), offset()));
  const next = observation(4, { x: 9.5, y: 2 }, view(-2, 7, 2.5), offset(25.5, 80.25));
  const moved = drag.preview(next);

  assert.deepEqual([moved.scene[0].x, moved.scene[0].y], [15.5, 14]);
  assert.deepEqual(moved.diagnostic.expectedScreenPosition, { x: 30.5, y: 117.75 });
  assert.deepEqual(moved.diagnostic.drift, { x: 13.75, y: -15 });
});

test('multi-selection previews are detached and return to the original view returns to baseline', () => {
  const original = scene();
  const initial = observation(20, { x: -1.5, y: 2.25 }, view(4, -3, 1.5), offset(10.25, 20.75));
  const drag = beginSceneDragViewportShift(original, [id('2'), id('1')], initial);
  const moved = drag.preview(observation(21, { x: 3.5, y: -1.75 }, view(-2, 1, 0.75), offset(30.5, 8.25)));
  assert.deepEqual(moved.scene.slice(0, 2).map(({ x, y }) => [x, y]), [[15, 16], [0, 36]]);

  moved.scene[0].x = 999;
  moved.diagnostic.originalGrabPoint.x = 999;
  const returned = drag.preview(observation(22, { x: -1.5, y: 2.25 }, view(4, -3, 1.5), offset(10.25, 20.75)));
  assert.deepEqual(returned.scene.map(({ x, y }) => [x, y]), [[10, 20], [-5, 40], [100, 100]]);
  assert.deepEqual(original.map(({ x, y }) => [x, y]), [[10, 20], [-5, 40], [100, 100]]);
});

test('finish returns the baseline-relative operation delta', () => {
  const drag = beginSceneDragViewportShift(scene(), [id('1'), id('2')],
    observation(1, { x: 0, y: 0 }, view(), offset()));
  const done = drag.finish(observation(2, { x: 2.5, y: -4 }, view(3, 2, 0.5), offset(25, 75)));
  assert.deepEqual(done.delta, [
    { id: id('1'), dx: 2.5, dy: -4 },
    { id: id('2'), dx: 2.5, dy: -4 },
  ]);
  assert.deepEqual(done.diagnostic.drift, { x: 1.25, y: -2 });
});

test('stale observations are rejected without consuming the next fresh observation', () => {
  const drag = beginSceneDragViewportShift(scene(), [id('1')],
    observation(8, { x: 0, y: 0 }, view(), offset()));
  assert.deepEqual(drag.preview(observation(8, { x: 1, y: 1 }, view(), offset())), {
    complete: false, reason: 'stale-observation', scene: null, diagnostic: null,
  });
  assert.equal(drag.preview(observation(9, { x: 1, y: 1 }, view(), offset())).complete, true);
  assert.equal(drag.preview(observation(7, { x: 2, y: 2 }, view(), offset())).reason, 'stale-observation');
});

test('invalid scales, points, sequence numbers and unrepresentable projections are rejected', () => {
  const initial = observation(1, { x: 0, y: 0 }, view(), offset());
  for (const zoom of [0, -1, Infinity, NaN]) {
    assert.throws(() => beginSceneDragViewportShift(scene(), [id('1')],
      { ...initial, viewport: view(0, 0, zoom) }), RangeError);
  }
  assert.throws(() => beginSceneDragViewportShift(scene(), [id('1')],
    { ...initial, sequence: 1.5 }), RangeError);
  assert.throws(() => beginSceneDragViewportShift(scene(), [id('1')],
    { ...initial, sample: { x: Infinity, y: 0 } }), RangeError);
  const drag = beginSceneDragViewportShift(scene(), [id('1')], initial);
  assert.throws(() => drag.preview({ sequence: 2, sample: { x: 0, y: 0 },
    editorOffset: offset(), viewport: view(0, 0, 0) }), RangeError);
});
