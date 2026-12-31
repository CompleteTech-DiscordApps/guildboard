import assert from 'node:assert/strict';
import {test} from 'node:test';
import {compareSceneMultiViewAgreement} from './scene-multi-view-agreement.mjs';

const landmarks = [
  {id: 'origin', scenePosition: {x: 0, y: 0}},
  {id: 'east', scenePosition: {x: 100, y: 0}},
  {id: 'south', scenePosition: {x: 0, y: 80}},
];

function view(id, editorOffset, viewport, ids = landmarks.map(item => item.id), options = {}) {
  return {
    id,
    boardId: options.boardId ?? 'board-a',
    revision: options.revision ?? 7,
    editorOffset,
    viewport,
    observations: ids.map(landmarkId => {
      const scene = landmarks.find(item => item.id === landmarkId)?.scenePosition ?? {x: 20, y: 30};
      return {id: landmarkId,
        clientPosition: {x: editorOffset.x + (scene.x + viewport.scrollX) * viewport.zoom,
          y: editorOffset.y + (scene.y + viewport.scrollY) * viewport.zoom}};
    }),
  };
}

function sample() {
  return {
    boardId: 'board-a', revision: 7, landmarks, tolerance: 1,
    views: [
      view('left', {x: 40, y: 25}, {scrollX: -12, scrollY: 8, zoom: 0.5}),
      view('right', {x: 110, y: 50}, {scrollX: 31, scrollY: -16, zoom: 1.25}),
    ],
  };
}

test('reprojects shared landmarks through independent offsets and zoom levels', () => {
  const result = compareSceneMultiViewAgreement(sample());
  assert.equal(result.compatible, true);
  assert.equal(result.agreed, true);
  assert.deepEqual(result.views.map(item => item.checked.length), [3, 3]);
  assert.deepEqual(result.views[0].checked[0].expectedClientPosition, {x: 34, y: 29});
  assert.deepEqual(result.views[1].checked[1].expectedClientPosition, {x: 273.75, y: 30});
});

test('finds a common erroneous shift even when all pairwise distances are preserved', () => {
  const input = sample();
  for (const item of input.views) for (const observation of item.observations) {
    observation.clientPosition.x += 6;
    observation.clientPosition.y -= 8;
  }
  const result = compareSceneMultiViewAgreement(input);
  assert.equal(result.agreed, false);
  assert.deepEqual(result.views.map(item => item.displaced.length), [3, 3]);
  assert.equal(result.views[0].displaced[0].pixelDistance, 10);
});

test('separates missing, extra, clipped, and displaced landmarks', () => {
  const input = sample();
  input.views[0].observations = input.views[0].observations.filter(item => item.id !== 'east');
  input.views[0].observations.push({id: 'foreign', clientPosition: {x: 10, y: 20}});
  input.views[1].observations[1].clientPosition.x += 4;
  input.views[1].observations[2].clipped = true;
  const result = compareSceneMultiViewAgreement(input);
  assert.deepEqual(result.views[0].missing, ['east']);
  assert.deepEqual(result.views[0].extra, ['foreign']);
  assert.deepEqual(result.views[1].clipped, ['south']);
  assert.deepEqual(result.views[1].displaced.map(item => item.id), ['east']);
});

test('does not report agreement when no landmark positions were compared', () => {
  const allClipped = sample();
  for (const item of allClipped.views) {
    for (const observation of item.observations) {
      observation.clipped = true;
      observation.clientPosition = {x: 9999, y: -9999};
    }
  }
  const clippedResult = compareSceneMultiViewAgreement(allClipped);
  assert.equal(clippedResult.agreed, false);
  assert.deepEqual(clippedResult.views.map(item => item.checked.length), [0, 0]);

  const emptyResult = compareSceneMultiViewAgreement({...sample(), landmarks: []});
  assert.equal(emptyResult.agreed, false);
  assert.deepEqual(emptyResult.views.map(item => item.checked.length), [0, 0]);
});

test('does not report agreement when any shared landmarks are clipped', () => {
  const input = sample();
  for (const item of input.views) {
    for (const observation of item.observations) {
      if (observation.id !== 'origin') {
        observation.clipped = true;
        observation.clientPosition = {x: observation.id === 'east' ? 500 : 900, y: -700};
      }
    }
  }

  const result = compareSceneMultiViewAgreement(input);
  assert.equal(result.agreed, false);
  assert.deepEqual(result.views.map(item => item.checked.length), [1, 1]);
  assert.deepEqual(result.views.map(item => item.clipped), [['east', 'south'], ['east', 'south']]);
});

test('reports board switches and mismatched revisions as incompatible', () => {
  const changedBoard = sample();
  changedBoard.views[1].boardId = 'board-b';
  const boardResult = compareSceneMultiViewAgreement(changedBoard);
  assert.equal(boardResult.compatible, false);
  assert.equal(boardResult.agreed, false);
  assert.equal(boardResult.reason, 'board-mismatch');

  const changedRevision = sample();
  changedRevision.views[1].revision = 8;
  const revisionResult = compareSceneMultiViewAgreement(changedRevision);
  assert.equal(revisionResult.compatible, false);
  assert.equal(revisionResult.reason, 'revision-mismatch');
});

test('does not mutate frozen input and returns detached preview coordinates', () => {
  const input = sample();
  for (const item of input.views) {
    Object.freeze(item.editorOffset);
    Object.freeze(item.viewport);
    for (const observation of item.observations) {
      Object.freeze(observation.clientPosition);
      Object.freeze(observation);
    }
    Object.freeze(item.observations);
    Object.freeze(item);
  }
  input.landmarks.forEach(item => { Object.freeze(item.scenePosition); Object.freeze(item); });
  Object.freeze(input.views);
  Object.freeze(input.landmarks);
  Object.freeze(input);
  const result = compareSceneMultiViewAgreement(input);
  result.views[0].checked[0].expectedClientPosition.x = 999;
  result.views[0].checked[0].measuredClientPosition.y = 999;
  assert.equal(input.landmarks[0].scenePosition.x, 0);
  assert.equal(input.views[0].observations[0].clientPosition.x, 34);
});

test('rejects invalid tolerance, duplicate identities, invalid zoom, and oversized inputs', () => {
  const base = sample();
  for (const tolerance of [-1, NaN, Infinity]) assert.throws(() => compareSceneMultiViewAgreement({...base, tolerance}), RangeError);
  assert.throws(() => compareSceneMultiViewAgreement({...base, landmarks: [...landmarks, landmarks[0]]}), /duplicate id/);
  const invalidZoom = sample();
  invalidZoom.views[0].viewport.zoom = 0;
  assert.throws(() => compareSceneMultiViewAgreement(invalidZoom), /zoom/);
  assert.throws(() => compareSceneMultiViewAgreement({...base, landmarks: Array(257).fill(landmarks[0])}), /at most 256/);
});
