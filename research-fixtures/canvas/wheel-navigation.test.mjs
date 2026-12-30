import assert from 'node:assert/strict';
import {test} from 'node:test';
import {normalizeWheelNavigation} from './wheel-navigation.mjs';

const base = {
  viewport: {width: 800, height: 600, scrollX: -40, scrollY: 20, zoom: 1},
  lineHeight: 20,
  pointer: {x: 310, y: 240},
  frameOffset: {x: 100, y: 60},
  zoomBounds: {min: 0.25, max: 4},
  targetIsCanvas: true,
};
const wheel = (deltaX = 0, deltaY = 0, deltaMode = 0) => ({deltaX, deltaY, deltaMode});

test('pans diagonally in scene units and leaves zoom alone', () => {
  const result = normalizeWheelNavigation({...base, event: wheel(40, -20), action: 'pan'});
  assert.equal(result.handled, true);
  assert.deepEqual(result.viewport, {...base.viewport, scrollX: -80, scrollY: 40});
});

test('normalizes fractional pixel, line, and page deltas into equivalent pans', () => {
  const expected = normalizeWheelNavigation({...base, event: wheel(2.5, -3.5), action: 'pan'}).viewport;
  assert.deepEqual(normalizeWheelNavigation({...base, event: wheel(0.125, -0.175, 1), action: 'pan'}).viewport, expected);
  assert.deepEqual(normalizeWheelNavigation({...base, event: wheel(0.003125, -0.005833333333333334, 2), action: 'pan'}).viewport, expected);
});

test('keeps the board point beneath the pointer through zoom with embedding offsets', () => {
  const result = normalizeWheelNavigation({...base, event: wheel(0, 60), action: 'zoom'});
  const oldPoint = (base.pointer.x - base.frameOffset.x) / base.viewport.zoom - base.viewport.scrollX;
  const newPoint = (base.pointer.x - base.frameOffset.x) / result.viewport.zoom - result.viewport.scrollX;
  assert.ok(Math.abs(oldPoint - newPoint) < 1e-10);
  assert.notEqual(result.viewport.zoom, base.viewport.zoom);
});

test('preserves the pointer anchor after zoom clamps at either bound', () => {
  for (const deltaY of [-1e6, 1e6]) {
    const result = normalizeWheelNavigation({...base, event: wheel(0, deltaY), action: 'zoom'});
    const before = (base.pointer.x - base.frameOffset.x) / base.viewport.zoom - base.viewport.scrollX;
    const after = (base.pointer.x - base.frameOffset.x) / result.viewport.zoom - result.viewport.scrollX;
    assert.ok(Math.abs(before - after) < 1e-10);
    assert.ok(result.viewport.zoom >= base.zoomBounds.min && result.viewport.zoom <= base.zoomBounds.max);
  }
});

test('keeps non-power-of-two zoom clamps in bounds for subsequent wheel events', () => {
  const input = {...base, zoomBounds: {min: 0.3, max: 10}};
  for (const [deltaY, bound] of [[1e6, input.zoomBounds.min], [-1e6, input.zoomBounds.max]]) {
    const clamped = normalizeWheelNavigation({...input, event: wheel(0, deltaY), action: 'zoom'});
    assert.equal(clamped.viewport.zoom, bound);
    assert.ok(clamped.viewport.zoom >= input.zoomBounds.min && clamped.viewport.zoom <= input.zoomBounds.max);

    for (const action of ['pan', 'zoom']) {
      const next = normalizeWheelNavigation({...input, viewport: clamped.viewport, event: wheel(1, 1), action});
      assert.equal(next.handled, true);
      assert.ok(next.viewport.zoom >= input.zoomBounds.min && next.viewport.zoom <= input.zoomBounds.max);
    }
  }
});

test('bounds extreme finite deltas without producing nonfinite viewport values', () => {
  for (const action of ['pan', 'zoom']) {
    const result = normalizeWheelNavigation({...base, event: wheel(Number.MAX_VALUE, -Number.MAX_VALUE), action});
    assert.equal(result.handled, true);
    for (const value of Object.values(result.viewport)) assert.ok(Number.isFinite(value));
  }
});

test('repeated zoom reversals return to the starting zoom and preserve each anchor', () => {
  let viewport = {...base.viewport};
  for (const deltaY of [30, -30, 30, -30]) {
    const result = normalizeWheelNavigation({...base, viewport, event: wheel(0, deltaY), action: 'zoom'});
    const before = (base.pointer.x - base.frameOffset.x) / viewport.zoom - viewport.scrollX;
    const after = (base.pointer.x - base.frameOffset.x) / result.viewport.zoom - result.viewport.scrollX;
    assert.ok(Math.abs(before - after) < 1e-10);
    viewport = result.viewport;
  }
  assert.ok(Math.abs(viewport.zoom - base.viewport.zoom) < 1e-12);
});

test('returns unhandled without a viewport change for other controls and invalid measurements', () => {
  for (const input of [
    {...base, targetIsCanvas: false},
    {...base, lineHeight: 0},
    {...base, pointer: {x: Infinity, y: 1}},
    {...base, viewport: {...base.viewport, width: 0}},
    {...base, zoomBounds: {min: 2, max: 1}},
    {...base, event: wheel(1, 2, 3)},
    {...base, action: 'touch'},
  ]) {
    const result = normalizeWheelNavigation({...input, event: input.event ?? wheel(1, 2), action: input.action ?? 'pan'});
    assert.deepEqual(result, {handled: false});
  }
});

test('does not mutate input objects', () => {
  const input = {...base, event: wheel(8, 16), action: 'pan'};
  const before = structuredClone(input);
  normalizeWheelNavigation(input);
  assert.deepEqual(input, before);
});
