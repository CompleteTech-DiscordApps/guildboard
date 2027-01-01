import assert from 'node:assert/strict';
import {test} from 'node:test';
import {ScopedSceneViewportBookmarks} from './scoped-bookmarks.mjs';
import {scenePointAtClientAnchor} from './viewport-roundtrip.mjs';

function createDiscordFixtures() {
  // Discord fixture IDs are synthetic. Both guilds intentionally reuse a board selector.
  return [
    {guildId: 'guild-alpha', boardId: 'board-shared', lineageId: 'lineage-a',
      viewerId: 'viewer-one', sessionId: 'session-one'},
    {guildId: 'guild-beta', boardId: 'board-shared', lineageId: 'lineage-a',
      viewerId: 'viewer-one', sessionId: 'session-one'},
  ];
}

const rectangleA = {x: 10, y: 20, width: 400, height: 300};
const rectangleB = {x: 25, y: 35, width: 900, height: 500};
const offsetA = {x: 100, y: 70};
const offsetB = {x: 210, y: 130};
const cameraA = {scrollX: -80, scrollY: 35, zoom: 0.75};
const anchorA = {x: 260, y: 170};

function harness() {
  const revoked = new Set();
  const bookmarks = new ScopedSceneViewportBookmarks({
    verifyContext: context => !revoked.has(`${context.guildId}:${context.boardId}:${context.viewerId}:${context.sessionId}`),
  });
  return {bookmarks, revoked};
}

function capture(bookmarks, context, sceneAnchor = anchorA, rectangle = rectangleA, offset = offsetA, viewport = cameraA) {
  return bookmarks.capture({context, sceneAnchor, usableViewport: rectangle, editorOffset: offset, viewport});
}

function assertRestoredAnchor(result, rect, offset, normalized, expected) {
  const clientAnchor = {x: rect.x + rect.width * normalized.x, y: rect.y + rect.height * normalized.y};
  const point = scenePointAtClientAnchor({clientAnchor, editorOffset: offset, viewport: result});
  assert.ok(Math.abs(point.x - expected.x) < 1e-9, `x anchor moved by ${point.x - expected.x}`);
  assert.ok(Math.abs(point.y - expected.y) < 1e-9, `y anchor moved by ${point.y - expected.y}`);
}

test('keeps colliding board selectors isolated by verified guild and restores the anchor across safe rectangles', () => {
  const {bookmarks} = harness();
  const [alphaRaw, betaRaw] = createDiscordFixtures();
  const alpha = bookmarks.activate(alphaRaw);
  const alphaSaved = capture(bookmarks, alpha);
  const beta = bookmarks.activate(betaRaw);
  const betaSaved = capture(bookmarks, beta, {x: -40, y: 80}, rectangleA, {x: 280, y: 250},
    {scrollX: 100, scrollY: -25, zoom: 1.25});

  const alphaAgain = bookmarks.activate(alphaRaw);
  const alphaRestored = bookmarks.restore({context: alphaAgain, usableViewport: rectangleB, editorOffset: offsetB});
  const betaAgain = bookmarks.activate(betaRaw);
  const betaRestored = bookmarks.restore({context: betaAgain, usableViewport: rectangleB, editorOffset: offsetB});
  assert.ok(alphaSaved && betaSaved);
  assert.notDeepEqual(alphaRestored, betaRestored);
  assertRestoredAnchor(alphaRestored, rectangleB, offsetB, alphaSaved.normalizedPosition, anchorA);
  assertRestoredAnchor(betaRestored, rectangleB, offsetB, betaSaved.normalizedPosition, {x: -40, y: 80});
});

test('access loss discards only that viewer guild-board camera across all lineages', () => {
  const {bookmarks, revoked} = harness();
  const [alphaRaw, betaRaw] = createDiscordFixtures();
  const alpha = bookmarks.activate(alphaRaw);
  capture(bookmarks, alpha);
  const beta = bookmarks.activate(betaRaw);
  capture(bookmarks, beta);
  const alphaNext = bookmarks.activate({...alphaRaw, lineageId: 'lineage-b'});
  capture(bookmarks, alphaNext);
  revoked.add('guild-alpha:board-shared:viewer-one:session-one');

  assert.equal(bookmarks.discardOnAccessLoss(alphaNext), true);
  assert.equal(bookmarks.restore({context: alphaNext, usableViewport: rectangleA, editorOffset: offsetA}), null);
  const betaAgain = bookmarks.activate(betaRaw);
  assert.notEqual(bookmarks.restore({context: betaAgain, usableViewport: rectangleA, editorOffset: offsetA}), null);
  assert.equal(bookmarks.discardOnAccessLoss(betaAgain), true);
  const betaAfterLoss = bookmarks.activate(betaRaw);
  assert.equal(bookmarks.restore({context: betaAfterLoss, usableViewport: rectangleA, editorOffset: offsetA}), null);
});

test('lineage retirement removes only other lineages for the matching guild board and viewer', () => {
  const {bookmarks} = harness();
  const [alphaRaw, betaRaw] = createDiscordFixtures();
  const oldAlpha = bookmarks.activate(alphaRaw);
  capture(bookmarks, oldAlpha);
  const newAlpha = bookmarks.activate({...alphaRaw, lineageId: 'lineage-b'});
  capture(bookmarks, newAlpha, {x: 5, y: 6});
  assert.equal(bookmarks.discardOtherLineages(newAlpha, 'lineage-b'), true);
  const oldAlphaAgain = bookmarks.activate(alphaRaw);
  assert.equal(bookmarks.restore({context: oldAlphaAgain, usableViewport: rectangleA, editorOffset: offsetA}), null);
  const betaAgain = bookmarks.activate(betaRaw);
  capture(bookmarks, betaAgain);
  assert.notEqual(bookmarks.restore({context: betaAgain, usableViewport: rectangleA, editorOffset: offsetA}), null);
  const newAlphaAgain = bookmarks.activate({...alphaRaw, lineageId: 'lineage-b'});
  assert.notEqual(bookmarks.restore({context: newAlphaAgain, usableViewport: rectangleA, editorOffset: offsetA}), null);
});

test('rejects stale capture after switching away and back to the same context', () => {
  const {bookmarks} = harness();
  const [alphaRaw] = createDiscordFixtures();
  const first = bookmarks.activate(alphaRaw);
  const lateCapture = {context: first, sceneAnchor: anchorA, usableViewport: rectangleA,
    editorOffset: offsetA, viewport: cameraA};
  const elsewhere = bookmarks.activate({...alphaRaw, boardId: 'other-board'});
  const returned = bookmarks.activate(alphaRaw);

  assert.equal(bookmarks.capture(lateCapture), null);
  assert.notEqual(capture(bookmarks, returned), null);
  assert.equal(bookmarks.restore({context: first, usableViewport: rectangleA, editorOffset: offsetA}), null);
  assert.equal(bookmarks.restore({context: elsewhere, usableViewport: rectangleA, editorOffset: offsetA}), null);
  assert.notEqual(bookmarks.restore({context: returned, usableViewport: rectangleA, editorOffset: offsetA}), null);
});

test('disposed viewer activations stay unique when the same session returns', () => {
  const {bookmarks} = harness();
  const [alphaRaw] = createDiscordFixtures();
  const beforeDispose = bookmarks.activate(alphaRaw);
  capture(bookmarks, beforeDispose);
  const lateCapture = {context: beforeDispose, sceneAnchor: anchorA, usableViewport: rectangleA,
    editorOffset: offsetA, viewport: {scrollX: 900, scrollY: 800, zoom: 2}};
  assert.equal(bookmarks.disposeViewer(beforeDispose.viewerId, beforeDispose.sessionId), true);

  const afterDispose = bookmarks.activate(alphaRaw);
  assert.equal(bookmarks.capture(lateCapture), null);
  assert.notEqual(capture(bookmarks, afterDispose), null);
  assert.notEqual(bookmarks.restore({context: afterDispose, usableViewport: rectangleA, editorOffset: offsetA}), null);
  assert.equal(bookmarks.restore({context: beforeDispose, usableViewport: rectangleA, editorOffset: offsetA}), null);
});

test('access loss discards a board after its viewer has switched to another board', () => {
  const {bookmarks, revoked} = harness();
  const [alphaRaw] = createDiscordFixtures();
  const alpha = bookmarks.activate(alphaRaw);
  capture(bookmarks, alpha);
  const otherBoard = bookmarks.activate({...alphaRaw, boardId: 'other-board'});
  capture(bookmarks, otherBoard, {x: 5, y: 6});
  assert.equal(bookmarks.discardOnAccessLoss({...alpha, boardId: 'other-board'}), false);
  revoked.add('guild-alpha:board-shared:viewer-one:session-one');

  assert.equal(bookmarks.discardOnAccessLoss(alpha), true);
  revoked.delete('guild-alpha:board-shared:viewer-one:session-one');
  const alphaAgain = bookmarks.activate(alphaRaw);
  assert.equal(bookmarks.restore({context: alphaAgain, usableViewport: rectangleA, editorOffset: offsetA}), null);
  const otherBoardAgain = bookmarks.activate({...alphaRaw, boardId: 'other-board'});
  assert.notEqual(bookmarks.restore({context: otherBoardAgain, usableViewport: rectangleA, editorOffset: offsetA}), null);
});

test('viewer replacement disposes old cameras, while stale logout cannot clear replacement state', () => {
  const {bookmarks} = harness();
  const [alphaRaw] = createDiscordFixtures();
  const oldSession = bookmarks.activate(alphaRaw);
  capture(bookmarks, oldSession);
  const replacement = bookmarks.activate({...alphaRaw, sessionId: 'session-two'});

  assert.equal(bookmarks.restore({context: oldSession, usableViewport: rectangleA, editorOffset: offsetA}), null);
  assert.equal(bookmarks.disposeViewer(oldSession.viewerId, oldSession.sessionId), false);
  assert.notEqual(capture(bookmarks, replacement), null);
  assert.equal(bookmarks.disposeViewer(replacement.viewerId, replacement.sessionId), true);
  assert.equal(bookmarks.restore({context: replacement, usableViewport: rectangleA, editorOffset: offsetA}), null);
});

test('rejects unverified and mismatched contexts without creating or discarding bookmarks', () => {
  const {bookmarks, revoked} = harness();
  const [alphaRaw] = createDiscordFixtures();
  revoked.add('guild-alpha:board-shared:viewer-one:session-one');
  assert.equal(bookmarks.activate(alphaRaw), null);
  revoked.clear();
  const alpha = bookmarks.activate(alphaRaw);
  capture(bookmarks, alpha);
  assert.equal(bookmarks.capture({context: {...alpha, guildId: 'guild-beta'}, sceneAnchor: anchorA,
    usableViewport: rectangleA, editorOffset: offsetA, viewport: cameraA}), null);
  assert.equal(bookmarks.discardOtherLineages(alpha, 'lineage-other'), false);
  assert.notEqual(bookmarks.restore({context: alpha, usableViewport: rectangleA, editorOffset: offsetA}), null);
});
