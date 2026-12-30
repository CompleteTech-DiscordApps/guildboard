// These captures are synthetic and exercise observation logic only.
import assert from 'node:assert/strict';
import test from 'node:test';
import {classifyViewerDropObservation, compareViewerDropSnapshots} from './canvas-viewer-drop.mjs';

function snapshot({liveText = 'Synthetic note', tombstoneVersion = 4, registrations = ['scene.json']} = {}) {
  return {
    elements: [
      {id: 'drop-live', type: 'text', text: liveText, isDeleted: false, version: 1},
      {id: 'drop-deleted', type: 'rectangle', isDeleted: true, version: tombstoneVersion},
    ],
    registrations: [...registrations],
  };
}

function classify(before, after, overrides = {}) {
  return classifyViewerDropObservation({
    before,
    after,
    eventReached: true,
    modeTransition: true,
    control: {effective: true},
    ...overrides,
  });
}

test('detects a delayed live-scene mutation in the settled capture', () => {
  const before = snapshot();
  const immediate = snapshot();
  assert.equal(compareViewerDropSnapshots(before, immediate).sceneChanged, false);

  // The later settled capture models a change that arrived after the drop task.
  const settled = snapshot({liveText: 'Synthetic note changed'});
  const result = classify(before, settled);
  assert.equal(result.status, 'changed');
  assert.equal(result.liveChanged, true);
  assert.equal(result.sceneChanged, true);
  assert.equal(result.deletedChanged, false);
});

test('detects a tombstone-only mutation even when live elements are identical', () => {
  const before = snapshot({tombstoneVersion: 4});
  const after = snapshot({tombstoneVersion: 5});
  const result = classify(before, after);
  assert.equal(result.liveChanged, false);
  assert.equal(result.deletedChanged, true);
  assert.equal(result.sceneChanged, true);
  assert.equal(result.status, 'changed');
});

test('reports a missed drop when the event did not reach the surface', () => {
  const result = classify(snapshot(), snapshot(), {eventReached: false});
  assert.equal(result.status, 'missed');
  assert.equal(result.liveChanged, false);
  assert.equal(result.deletedChanged, false);
  assert.equal(result.registrationsChanged, false);
});

test('distinguishes a reached drop with no observed change from a missed event', () => {
  const result = classify(snapshot(), snapshot());
  assert.equal(result.eventReached, true);
  assert.equal(result.status, 'unchanged');
});

test('treats a failed viewer mode transition as inconclusive', () => {
  const result = classify(snapshot(), snapshot(), {modeTransition: false});
  assert.equal(result.status, 'inconclusive');
});

test('treats an ineffective writable control as inconclusive', () => {
  const result = classify(snapshot(), snapshot(), {control: {effective: false}});
  assert.equal(result.status, 'inconclusive');
});

test('records file registration changes independently from scene changes', () => {
  const result = classify(snapshot(), snapshot({registrations: ['scene.json', 'drop.json']}));
  assert.equal(result.registrationsChanged, true);
  assert.equal(result.sceneChanged, false);
  assert.equal(result.status, 'changed');
});
