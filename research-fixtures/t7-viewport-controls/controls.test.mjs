import assert from 'node:assert/strict';
import test from 'node:test';

import { createViewportControls } from './controls.mjs';

const initialViewport = { x: 0, y: 0, zoom: 1 };
const bounds = {
  x: { min: -2, max: 2 },
  y: { min: -2, max: 2 },
  zoom: { min: 0.5, max: 2 },
};

function create(options = {}) {
  return createViewportControls({
    viewport: initialViewport,
    bounds,
    ...options,
  });
}

function control(state, action) {
  return state.controls.find((item) => item.action === action);
}

test('keyboard and single-pointer activation share the same named action behavior', () => {
  // The fixture has one activation entry point, independent of input events.
  const keyboard = create();
  const pointer = create();

  const keyboardResult = keyboard.activate('panRight', 'keyboard');
  const pointerResult = pointer.activate('panRight', 'pointer');

  assert.equal(keyboardResult.accepted, true);
  assert.equal(pointerResult.accepted, true);
  assert.deepEqual(keyboardResult.state.viewport, { x: 1, y: 0, zoom: 1 });
  assert.deepEqual(pointerResult.state, keyboardResult.state);
});

test('bounded repeated pan and zoom actions stop at limits and report concise changes', () => {
  const controls = create();

  for (let i = 0; i < 5; i += 1) controls.activate('panRight');
  for (let i = 0; i < 5; i += 1) controls.activate('zoomIn');

  const state = controls.getState();
  assert.deepEqual(state.viewport, { x: 2, y: 0, zoom: 2 });
  assert.equal(control(state, 'panRight').enabled, false);
  assert.equal(control(state, 'zoomIn').enabled, false);
  assert.match(state.feedback, /zoom/i);

  const repeatedAtBounds = controls.activate('zoomIn');
  assert.equal(repeatedAtBounds.accepted, false);
  assert.equal(repeatedAtBounds.changed, false);
  assert.deepEqual(repeatedAtBounds.state.viewport, state.viewport);
  assert.equal(control(repeatedAtBounds.state, 'zoomIn').enabled, false);
});

test('reset restores the supplied initial viewport within caller-provided bounds', () => {
  const controls = create({
    viewport: { x: 1, y: -1, zoom: 1.5 },
  });

  controls.activate('panLeft');
  controls.activate('panUp');
  controls.activate('zoomOut');
  const result = controls.activate('reset');

  assert.equal(result.accepted, true);
  assert.equal(result.changed, true);
  assert.deepEqual(result.state.viewport, { x: 1, y: -1, zoom: 1.5 });
});

test('changing zoom limits preserves the focused named action', () => {
  const controls = create();
  controls.update({
    viewport: { x: 0, y: 0, zoom: 2 },
    bounds: { ...bounds, zoom: { min: 0.5, max: 2 } },
  });

  const state = controls.getState();
  assert.equal(state.focusedAction, 'zoomIn');
  assert.equal(control(state, 'zoomIn').enabled, false);

  controls.update({
    viewport: { x: 0, y: 0, zoom: 1 },
    bounds: { ...bounds, zoom: { min: 0.25, max: 3 } },
  });
  const restored = controls.getState();
  assert.equal(restored.focusedAction, 'zoomIn');
  assert.equal(control(restored, 'zoomIn').enabled, true);
});

test('read-only board access still permits local navigation without edit or broadcast outputs', () => {
  const controls = create({ readOnly: true });
  const before = controls.getState();

  const result = controls.activate('panDown');

  assert.equal(result.accepted, true);
  assert.deepEqual(result.state.viewport, { x: 0, y: 1, zoom: 1 });
  assert.equal(result.state.readOnly, true);
  assert.deepEqual(before, {
    ...before,
    viewport: { x: 0, y: 0, zoom: 1 },
  });
  assert.equal('boardEdit' in result, false);
  assert.equal('presenterBroadcast' in result, false);
  assert.equal('operations' in result.state, false);
  assert.equal('broadcasts' in result.state, false);
});

test('loss of board access disables actions and refuses activation without changing state', () => {
  const controls = create();
  controls.update({ hasBoardAccess: false });
  const before = controls.getState();

  assert.equal(before.available, false);
  assert.equal(before.controls.every((item) => item.enabled === false), true);
  const refused = controls.activate('zoomIn');
  assert.equal(refused.accepted, false);
  assert.equal(refused.changed, false);
  assert.deepEqual(refused.state, before);
});
