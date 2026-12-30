import assert from 'node:assert/strict';
import {test} from 'node:test';
import {SceneViewportBookmarks} from './scene-viewport-bookmarks.mjs';

const board = 'synthetic-board';
const lineage = 'lineage-a';
const sceneAnchor = {x: 420, y: -75};
const viewport = {scrollX: -350, scrollY: -10, zoom: 0.8};

function captureAt({rect, offset, point = sceneAnchor, view = viewport, boardId = board, lineageId = lineage}) {
  const bookmarks = new SceneViewportBookmarks();
  bookmarks.captured = bookmarks.capture({boardId, lineageId, sceneAnchor: point, usableViewport: rect,
    editorOffset: offset, viewport: view});
  return bookmarks;
}

function assertAnchor(restored, rect, offset, normalized, expected = sceneAnchor) {
  const client = {x: rect.x + rect.width * normalized.x, y: rect.y + rect.height * normalized.y};
  assert.ok(Math.abs((client.x - offset.x) / restored.zoom - restored.scrollX - expected.x) < 1e-9);
  assert.ok(Math.abs((client.y - offset.y) / restored.zoom - restored.scrollY - expected.y) < 1e-9);
}

test('preserves an anchor and normalized place through portrait-to-landscape resize', () => {
  const bookmarks = captureAt({rect: {x: 10, y: 30, width: 360, height: 720}, offset: {x: 100, y: 210}});
  const restored = bookmarks.restore({boardId: board, lineageId: lineage,
    usableViewport: {x: 20, y: 40, width: 900, height: 500}, editorOffset: {x: 245, y: 140}});
  assert.equal(restored.zoom, viewport.zoom);
  assertAnchor(restored, {x: 20, y: 40, width: 900, height: 500}, {x: 245, y: 140}, bookmarks.captured.normalizedPosition);
});

test('retains asymmetric normalized coordinates and the supplied viewport convention', () => {
  const bookmarks = captureAt({rect: {x: 8, y: 16, width: 400, height: 300}, offset: {x: 108, y: 91},
    view: {scrollX: -350, scrollY: -10, zoom: 0.8}});
  const restored = bookmarks.restore({boardId: board, lineageId: lineage,
    usableViewport: {x: 0, y: 0, width: 800, height: 600}, editorOffset: {x: 32, y: 48}});
  assert.equal(restored.zoom, viewport.zoom);
  assertAnchor(restored, {x: 0, y: 0, width: 800, height: 600}, {x: 32, y: 48}, bookmarks.captured.normalizedPosition);
});

test('survives repeated viewport round trips without moving the stored scene anchor', () => {
  const bookmarks = captureAt({rect: {x: 0, y: 0, width: 400, height: 300}, offset: {x: 140, y: 75}});
  const sizes = [
    {x: 10, y: 20, width: 900, height: 600, editorOffset: {x: 190, y: 170}},
    {x: 0, y: 0, width: 360, height: 720, editorOffset: {x: 90, y: 360}},
    {x: 15, y: 25, width: 1200, height: 700, editorOffset: {x: 315, y: 200}},
  ];
  for (const size of sizes) {
    const result = bookmarks.restore({boardId: board, lineageId: lineage,
      usableViewport: size, editorOffset: size.editorOffset});
    const anchorClient = {x: size.x + size.width * bookmarks.captured.normalizedPosition.x,
      y: size.y + size.height * bookmarks.captured.normalizedPosition.y};
    assert.ok(Math.abs((anchorClient.x - size.editorOffset.x) / result.zoom - result.scrollX - sceneAnchor.x) < 1e-9);
    assert.ok(Math.abs((anchorClient.y - size.editorOffset.y) / result.zoom - result.scrollY - sceneAnchor.y) < 1e-9);
  }
});

test('isolates boards with overlapping coordinates and lineages', () => {
  const bookmarks = new SceneViewportBookmarks();
  bookmarks.capture({boardId: 'board-a', lineageId: 'lineage-a', sceneAnchor: {x: 10, y: 20},
    usableViewport: {x: 0, y: 0, width: 400, height: 300}, editorOffset: {x: 100, y: 75},
    viewport: {scrollX: 0, scrollY: 0, zoom: 1}});
  bookmarks.capture({boardId: 'board-b', lineageId: 'lineage-a', sceneAnchor: {x: 10, y: 20},
    usableViewport: {x: 0, y: 0, width: 400, height: 300}, editorOffset: {x: 300, y: 225},
    viewport: {scrollX: 0, scrollY: 0, zoom: 2}});
  bookmarks.capture({boardId: 'board-a', lineageId: 'lineage-b', sceneAnchor: {x: 10, y: 20},
    usableViewport: {x: 0, y: 0, width: 400, height: 300}, editorOffset: {x: 200, y: 150},
    viewport: {scrollX: 0, scrollY: 0, zoom: 0.5}});
  assert.deepEqual(bookmarks.restore({boardId: 'board-a', lineageId: 'lineage-a',
    usableViewport: {x: 0, y: 0, width: 800, height: 600}, editorOffset: {x: 0, y: 0}}),
  {scrollX: 210.00000000000003, scrollY: 170, zoom: 1});
  assert.deepEqual(bookmarks.restore({boardId: 'board-b', lineageId: 'lineage-a',
    usableViewport: {x: 0, y: 0, width: 800, height: 600}, editorOffset: {x: 0, y: 0}}),
  {scrollX: 310, scrollY: 245, zoom: 2});
  const restoredOtherLineage = bookmarks.restore({boardId: 'board-a', lineageId: 'lineage-b',
    usableViewport: {x: 0, y: 0, width: 800, height: 600}, editorOffset: {x: 0, y: 0}});
  assert.ok(Math.abs(restoredOtherLineage.scrollX - 810) < 1e-9);
  assert.equal(restoredOtherLineage.scrollY, 620);
  assert.equal(restoredOtherLineage.zoom, 0.5);
});

test('document restore retires bookmarks from the previous lineage', () => {
  const bookmarks = captureAt({rect: {x: 0, y: 0, width: 400, height: 300}, offset: {x: 100, y: 100}});
  assert.equal(bookmarks.discardOtherLineages(board, 'lineage-restored'), true);
  assert.equal(bookmarks.restore({boardId: board, lineageId: lineage,
    usableViewport: {x: 0, y: 0, width: 400, height: 300}, editorOffset: {x: 0, y: 0}}), null);
  assert.equal(bookmarks.restore({boardId: board, lineageId: 'lineage-restored',
    usableViewport: {x: 0, y: 0, width: 400, height: 300}, editorOffset: {x: 0, y: 0}}), null);
});

test('access loss discards all bookmarks for the board and leaves other boards intact', () => {
  const bookmarks = captureAt({rect: {x: 0, y: 0, width: 400, height: 300}, offset: {x: 100, y: 75}});
  bookmarks.capture({boardId: 'other-board', lineageId: lineage, sceneAnchor, usableViewport: {x: 0, y: 0, width: 400, height: 300},
    editorOffset: {x: 100, y: 75}, viewport});
  assert.equal(bookmarks.discardOnAccessLoss(board), true);
  assert.equal(bookmarks.restore({boardId: board, lineageId: lineage,
    usableViewport: {x: 0, y: 0, width: 400, height: 300}, editorOffset: {x: 0, y: 0}}), null);
  assert.notEqual(bookmarks.restore({boardId: 'other-board', lineageId: lineage,
    usableViewport: {x: 0, y: 0, width: 400, height: 300}, editorOffset: {x: 0, y: 0}}), null);
});

test('ignores invalid, nonfinite, and zero-size captures without replacing a valid bookmark', () => {
  const bookmarks = captureAt({rect: {x: 0, y: 0, width: 400, height: 300}, offset: {x: 100, y: 75}});
  for (const invalid of [
    {usableViewport: {x: 0, y: 0, width: 0, height: 300}},
    {usableViewport: {x: 0, y: 0, width: 400, height: 0}},
    {sceneAnchor: {x: NaN, y: 1}},
    {editorOffset: {x: Infinity, y: 1}},
    {viewport: {scrollX: 0, scrollY: 0, zoom: 0}},
    {viewport: {scrollX: 0, scrollY: 0, zoom: Infinity}},
  ]) {
    assert.equal(bookmarks.capture({boardId: board, lineageId: lineage, sceneAnchor, usableViewport: {x: 0, y: 0, width: 400, height: 300},
      editorOffset: {x: 100, y: 75}, viewport, ...invalid}), null);
  }
  const restored = bookmarks.restore({boardId: board, lineageId: lineage,
    usableViewport: {x: 0, y: 0, width: 800, height: 600}, editorOffset: {x: 0, y: 0}});
  assert.equal(restored.zoom, viewport.zoom);
  assertAnchor(restored, {x: 0, y: 0, width: 800, height: 600}, {x: 0, y: 0}, bookmarks.captured.normalizedPosition);
});
