import assert from 'node:assert/strict';
import test from 'node:test';
import {createStaleDrag} from './canvas-stale-drag.mjs';

const scene = () => [
  {id: 'a', x: 10, y: 20, version: 1, isDeleted: false},
  {id: 'b', x: 30, y: 40, version: 4, isDeleted: false},
  {id: 'remote', x: 50, y: 60, version: 2, isDeleted: false},
];

const start = (elements = scene(), selectedIds = ['a'], boardId = 'board-1') =>
  createStaleDrag({boardId, elements, selectedIds, pointer: {x: 100, y: 200}});

const xy = elements => Object.fromEntries(elements.map(({id, x, y}) => [id, [x, y]]));

test('unrelated accepted edits remain visible while the original basis previews cleanly', () => {
  const drag = start();
  const next = scene();
  next[2] = {...next[2], x: 77, version: 3};
  const result = drag.accept({boardId: 'board-1', elements: next});
  const moved = drag.move({x: 107, y: 194});

  assert.equal(result.stale, false);
  assert.deepEqual(xy(moved.preview), {a: [17, 14], b: [30, 40], remote: [77, 60]});
  assert.deepEqual(xy(moved.accepted), {a: [10, 20], b: [30, 40], remote: [77, 60]});
});

test('a tombstone followed by reuse of the same ID is stale and never rebased', () => {
  const drag = start();
  const deleted = scene();
  deleted[0] = {...deleted[0], isDeleted: true, version: 2};
  const first = drag.accept({boardId: 'board-1', elements: deleted});
  const reused = scene();
  reused[0] = {...reused[0], x: 900, version: 1};
  const second = drag.accept({boardId: 'board-1', elements: reused});

  assert.equal(first.stale, true);
  assert.equal(second.stale, true);
  assert.equal(second.staleReason, 'member-replaced');
  assert.deepEqual(xy(second.preview), {a: [900, 20], b: [30, 40], remote: [50, 60]});
});

test('lost pointer capture cancels to the latest accepted projection', () => {
  const drag = start();
  const latest = scene();
  latest[2].x = 88;
  drag.accept({boardId: 'board-1', elements: latest});
  drag.move({x: 130, y: 200});
  const result = drag.cancel('pointer-capture-lost');

  assert.equal(result.phase, 'pointer-capture-lost');
  assert.deepEqual(result.preview, latest);
  assert.deepEqual(result.accepted, latest);
});

test('switching boards is stale even when selected IDs and versions match', () => {
  const drag = start();
  const otherBoard = scene();
  otherBoard[0].x = 700;
  const result = drag.switchBoard('board-2', {boardId: 'board-2', elements: otherBoard});

  assert.equal(result.stale, true);
  assert.equal(result.staleReason, 'board-changed');
  assert.deepEqual(xy(result.preview), {a: [700, 20], b: [30, 40], remote: [50, 60]});
});

test('a changed selected group member invalidates the whole pending preview', () => {
  const drag = start(scene(), ['a', 'b']);
  const changed = scene();
  changed[1] = {...changed[1], x: 31, version: 5};
  const result = drag.accept({boardId: 'board-1', elements: changed});

  assert.equal(result.stale, true);
  assert.equal(result.staleReason, 'member-changed');
  assert.deepEqual(result.preview, changed);
});

test('a late pointer release after cancellation cannot restore the preview', () => {
  const drag = start();
  const latest = scene();
  latest[2].y = 99;
  drag.accept({boardId: 'board-1', elements: latest});
  drag.cancel();
  const result = drag.release({x: 400, y: 500});

  assert.equal(result.phase, 'cancelled');
  assert.deepEqual(result.preview, latest);
});

test('a clean drag keeps its initial identity and version basis through release', () => {
  const drag = start();
  const result = drag.release({x: 110, y: 215});

  assert.equal(result.phase, 'dragging');
  assert.equal(result.stale, false);
  assert.deepEqual(xy(result.preview), {a: [20, 35], b: [30, 40], remote: [50, 60]});
  assert.deepEqual(xy(result.accepted), {a: [10, 20], b: [30, 40], remote: [50, 60]});
});
