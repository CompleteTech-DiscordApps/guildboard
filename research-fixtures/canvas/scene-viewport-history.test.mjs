import assert from 'node:assert/strict';
import {test} from 'node:test';
import {SceneViewportHistory} from './scene-viewport-history.mjs';

const board = 'synthetic-board';
const start = {scrollX: 0, scrollY: 0, zoom: 1};
const view = (scrollX, scrollY = 0, zoom = 1) => ({scrollX, scrollY, zoom});

function history(options) {
  const result = new SceneViewportHistory(options);
  result.selectBoard(board, start);
  return result;
}

test('coalesces pan and zoom updates into one entry when each gesture completes', () => {
  const camera = history();
  const pan = camera.beginGesture({kind: 'pan'});
  camera.updateGesture(pan, view(5));
  camera.updateGesture(pan, view(12, -3));
  assert.deepEqual(camera.completeGesture(pan), {
    boardId: board, viewport: view(12, -3), canUndo: true, canRedo: false,
  });
  assert.deepEqual(camera.undo().viewport, start);
  const zoom = camera.beginGesture({kind: 'zoom'});
  camera.updateGesture(zoom, view(8, -4, 1.5));
  camera.updateGesture(zoom, view(8, -4, 2));
  assert.deepEqual(camera.completeGesture(zoom).viewport, view(8, -4, 2));
  assert.deepEqual(camera.undo().viewport, start);
  assert.deepEqual(camera.redo().viewport, view(8, -4, 2));
});

test('cancelling restores the gesture start without consuming or branching history', () => {
  const camera = history();
  let token = camera.beginGesture();
  camera.updateGesture(token, view(10));
  camera.completeGesture(token);
  assert.deepEqual(camera.undo().viewport, start);
  token = camera.beginGesture();
  camera.updateGesture(token, view(-20));
  assert.deepEqual(camera.cancelGesture(token).viewport, start);
  assert.equal(camera.snapshot().canRedo, true);
  assert.deepEqual(camera.redo().viewport, view(10));
});

test('branching after undo discards the old forward path only after a changed completion', () => {
  const camera = history();
  let token = camera.beginGesture();
  camera.updateGesture(token, view(10));
  camera.completeGesture(token);
  token = camera.beginGesture();
  camera.updateGesture(token, view(20));
  camera.completeGesture(token);
  camera.undo();
  camera.undo();
  token = camera.beginGesture();
  camera.updateGesture(token, view(-5));
  camera.completeGesture(token);
  assert.equal(camera.snapshot().canRedo, false);
  assert.deepEqual(camera.undo().viewport, start);
  assert.deepEqual(camera.redo().viewport, view(-5));
});

test('unchanged and cancelled gestures preserve redo history', () => {
  const camera = history();
  const token = camera.beginGesture();
  camera.updateGesture(token, view(2));
  camera.completeGesture(token);
  camera.undo();
  const unchanged = camera.beginGesture();
  camera.updateGesture(unchanged, start);
  camera.completeGesture(unchanged);
  assert.equal(camera.snapshot().canRedo, true);
  const cancelled = camera.beginGesture();
  camera.updateGesture(cancelled, view(99));
  camera.cancelGesture(cancelled);
  assert.equal(camera.snapshot().canRedo, true);
  assert.deepEqual(camera.redo().viewport, view(2));
});

test('capacity evicts the oldest completed states while retaining the current state', () => {
  const camera = history({capacity: 2});
  for (const x of [1, 2, 3]) {
    const token = camera.beginGesture();
    camera.updateGesture(token, view(x));
    camera.completeGesture(token);
  }
  assert.deepEqual(camera.undo().viewport, view(2));
  assert.deepEqual(camera.undo().viewport, view(1));
  assert.equal(camera.undo(), null);
  assert.deepEqual(camera.redo().viewport, view(2));
  assert.deepEqual(camera.redo().viewport, view(3));
});

test('rejects invalid transforms without changing the last valid camera or gesture', () => {
  const camera = history();
  const token = camera.beginGesture();
  for (const viewport of [
    null,
    {scrollX: NaN, scrollY: 0, zoom: 1},
    {scrollX: 0, scrollY: Infinity, zoom: 1},
    {scrollX: 0, scrollY: 0, zoom: 0},
    {scrollX: 0, scrollY: 0, zoom: -1},
    {scrollX: 0, scrollY: 0, zoom: Infinity},
  ]) {
    assert.throws(() => camera.updateGesture(token, viewport), RangeError);
  }
  assert.deepEqual(camera.updateGesture(token, view(4)).viewport, view(4));
  assert.throws(() => camera.completeGesture(token, {scrollX: 0, scrollY: 0, zoom: 0}), RangeError);
  assert.deepEqual(camera.snapshot().viewport, view(4));
  assert.deepEqual(camera.completeGesture(token).viewport, view(4));
});

test('a new gesture interrupts the old one, restores its start and fences stale completion', () => {
  const camera = history();
  const old = camera.beginGesture({kind: 'pan'});
  camera.updateGesture(old, view(50));
  const current = camera.beginGesture({kind: 'zoom'});
  assert.deepEqual(camera.snapshot().viewport, start);
  assert.equal(camera.completeGesture(old, view(60)), null);
  camera.updateGesture(current, view(0, 0, 2));
  assert.deepEqual(camera.completeGesture(current).viewport, view(0, 0, 2));
  assert.deepEqual(camera.undo().viewport, start);
});

test('board switches cancel in-flight changes, retain independent histories and reject stale completions', () => {
  const camera = history();
  const first = camera.beginGesture();
  camera.updateGesture(first, view(10));
  assert.deepEqual(camera.selectBoard('other-board', view(100)).viewport, view(100));
  assert.equal(camera.completeGesture(first, view(20)), null);
  const second = camera.beginGesture();
  camera.updateGesture(second, view(120));
  camera.completeGesture(second);
  camera.selectBoard(board);
  assert.deepEqual(camera.snapshot().viewport, start);
  assert.equal(camera.snapshot().canUndo, false);
  const third = camera.beginGesture();
  camera.updateGesture(third, view(15));
  camera.completeGesture(third);
  assert.deepEqual(camera.undo().viewport, start);
  camera.selectBoard('other-board');
  assert.deepEqual(camera.undo().viewport, view(100));
});

test('a failed first selection leaves the previously selected board active', () => {
  const camera = history();
  assert.throws(() => camera.selectBoard('uninitialized-board'), RangeError);
  assert.deepEqual(camera.snapshot().viewport, start);
  assert.equal(camera.snapshot().boardId, board);
});

test('returned snapshots and entry arrays cannot mutate stored viewport positions', () => {
  const camera = history({capacity: 2});
  const selected = camera.snapshot();
  selected.viewport.scrollX = 999;
  const token = camera.beginGesture();
  const supplied = view(8, -2, 1.25);
  camera.updateGesture(token, supplied);
  supplied.scrollX = -500;
  const completed = camera.completeGesture(token);
  completed.viewport.scrollY = 700;
  assert.deepEqual(camera.snapshot().viewport, view(8, -2, 1.25));
  const undone = camera.undo();
  undone.viewport.zoom = 42;
  assert.deepEqual(camera.redo().viewport, view(8, -2, 1.25));
});

test('camera history remains independent of document undo, presentation and bookmarks', () => {
  const camera = history();
  const token = camera.beginGesture({kind: 'pan'});
  camera.updateGesture(token, view(3));
  camera.completeGesture(token);
  assert.equal(typeof camera.undo, 'function');
  assert.equal(camera.snapshot().viewport.scrollX, 3);
  assert.equal(camera.snapshot().boardId, board);
});
