import assert from 'node:assert/strict';
import test from 'node:test';
import {auditViewerTransientEdits} from './scene-viewer-transient-edits.mjs';

const current = Object.freeze({board: 'board-a', load: 1});
const surfaces = (overrides = {}) => ({
  textEditor: false,
  resizeGrip: false,
  stylePopover: false,
  activeTool: false,
  navigationControl: false,
  ...overrides,
});
const frame = (number, overrides = {}) => ({
  board: current.board,
  load: current.load,
  frame: number,
  phase: 'ready',
  role: 'viewer',
  focused: true,
  observed: true,
  surfaces: surfaces(),
  ...overrides,
});

test('finds a one-frame editor flash even when surrounding and final frames are clean', () => {
  const scene = Object.freeze([{id: 'same-scene', x: 1}]);
  const preview = auditViewerTransientEdits({current, initialScene: scene, finalScene: scene, frames: [
    frame(1),
    frame(2, {phase: 'hydrating', surfaces: surfaces({textEditor: true})}),
    frame(3),
  ]});

  assert.deepEqual(preview.surfaces.textEditor, {
    totalExposureFrames: 1,
    prohibitedExposureFrames: 1,
    firstOffendingFrame: 2,
  });
  assert.deepEqual(preview.sceneEquivalent, true);
});

test('counts persistent navigation in viewers without flagging it as an edit surface', () => {
  const preview = auditViewerTransientEdits({current, frames: [
    frame(5, {surfaces: surfaces({navigationControl: true})}),
    frame(6, {focused: false, surfaces: surfaces({navigationControl: true})}),
  ]});

  assert.deepEqual(preview.surfaces.navigationControl, {
    totalExposureFrames: 2,
    prohibitedExposureFrames: 0,
    firstOffendingFrame: null,
  });
  assert.equal(preview.offending, false);
});

test('allows edit surfaces while editing and catches their exposure after viewer demotion', () => {
  const preview = auditViewerTransientEdits({current, frames: [
    frame(1, {role: 'editor', surfaces: surfaces({resizeGrip: true, activeTool: true})}),
    frame(2, {role: 'viewer', focused: false, surfaces: surfaces({resizeGrip: true})}),
    frame(3, {role: 'viewer'}),
  ]});

  assert.deepEqual(preview.surfaces.resizeGrip, {
    totalExposureFrames: 2,
    prohibitedExposureFrames: 1,
    firstOffendingFrame: 2,
  });
  assert.deepEqual(preview.surfaces.activeTool, {
    totalExposureFrames: 1,
    prohibitedExposureFrames: 0,
    firstOffendingFrame: null,
  });
});

test('reports exposure totals and first offending frame for each prohibited surface', () => {
  const preview = auditViewerTransientEdits({current, frames: [
    frame(10, {surfaces: surfaces({textEditor: true, stylePopover: true})}),
    frame(11, {surfaces: surfaces({textEditor: true, resizeGrip: true, activeTool: true})}),
  ]});

  assert.deepEqual(preview.surfaces.textEditor, {
    totalExposureFrames: 2,
    prohibitedExposureFrames: 2,
    firstOffendingFrame: 10,
  });
  assert.deepEqual(preview.surfaces.resizeGrip, {
    totalExposureFrames: 1,
    prohibitedExposureFrames: 1,
    firstOffendingFrame: 11,
  });
  assert.deepEqual(preview.surfaces.stylePopover, {
    totalExposureFrames: 1,
    prohibitedExposureFrames: 1,
    firstOffendingFrame: 10,
  });
  assert.deepEqual(preview.surfaces.activeTool, {
    totalExposureFrames: 1,
    prohibitedExposureFrames: 1,
    firstOffendingFrame: 11,
  });
});

test('marks absent observations missing instead of treating them as clean frames', () => {
  const preview = auditViewerTransientEdits({current, frames: [
    frame(1, {observed: false, surfaces: null}),
    frame(2),
  ]});

  assert.deepEqual(preview.missingFrames, [1]);
  assert.equal(preview.observedFrames, 1);
  assert.equal(preview.cleanFrames, 1);
});

test('ignores callbacks from another board load and keeps the returned preview detached', () => {
  const stale = Object.freeze({board: 'board-b', load: 2});
  const source = Object.freeze([
    Object.freeze(frame(1, {surfaces: Object.freeze(surfaces({stylePopover: true}))})),
    Object.freeze({...frame(2), board: stale.board, load: stale.load}),
  ]);
  const preview = auditViewerTransientEdits({current, frames: source});

  assert.equal(preview.surfaces.stylePopover.totalExposureFrames, 1);
  assert.equal(preview.frames.length, 1);
  assert.notEqual(preview.frames, source);
  assert.notEqual(preview.frames[0], source[0]);
  assert.equal(Object.isFrozen(source[0].surfaces), true);
  preview.frames[0].surfaces.stylePopover = false;
  preview.frames[0].frame = 99;
  assert.equal(source[0].surfaces.stylePopover, true);
  assert.equal(source[0].frame, 1);
});

test('rejects unbounded, malformed and unordered observation traces', () => {
  assert.throws(() => auditViewerTransientEdits({current, frames: Array(257).fill(frame(1))}), /at most 256/);
  assert.throws(() => auditViewerTransientEdits({current, frames: [frame(1, {role: 'guest'})]}), /role/);
  assert.throws(() => auditViewerTransientEdits({current, frames: [frame(2), frame(1)]}), /increasing/);
});

test('bounds string load identities in current and all frames', () => {
  for (const load of ['x', 'x'.repeat(128)]) {
    const identity = {board: current.board, load};
    const preview = auditViewerTransientEdits({current: identity, frames: [frame(1, {load})]});
    assert.equal(preview.current.load, load);
    assert.equal(preview.frames[0].load, load);
  }
  for (const load of ['', 'x'.repeat(129)]) {
    assert.throws(() => auditViewerTransientEdits({current: {...current, load}, frames: []}), /bounded board and load/);
    assert.throws(() => auditViewerTransientEdits({current, frames: [frame(1, {load})]}), /bounded board and load/);
    assert.throws(() => auditViewerTransientEdits({current, frames: [frame(1, {board: 'stale', load})]}), /bounded board and load/);
  }
});
