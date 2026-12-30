import assert from 'node:assert/strict';
import test from 'node:test';
import {preserveElementIds} from './preserve-ids.mjs';
import {runCanvasSnapshotOwnershipScenario} from './canvas-snapshot-ownership.mjs';

test('synthetic driver records owned samples across in-place edits, reorder and file removal', () => {
  const result = runCanvasSnapshotOwnershipScenario();

  assert.equal(result.events.length, 4);
  assert.deepEqual(result.events.map(event => event.elements[0].x), [4, 19, 19, 55]);
  assert.deepEqual(result.events.map(event => event.files), [['fileA'], ['fileA'], ['fileA'], []]);
  assert.deepEqual(result.events[1].elements.map(({id, isDeleted}) => [id, isDeleted]), [
    ['shape-a', false], ['shape-b', true],
  ]);
  assert.deepEqual(Object.keys(result.events[0].elements[0]).sort(),
    ['height', 'id', 'isDeleted', 'type', 'version', 'width', 'x', 'y']);

  // Later source mutations cannot rewrite earlier event projections.
  assert.deepEqual(result.events[0].elements.map(element => element.x), [4, 40]);
  assert.deepEqual(result.events[0].files, ['fileA']);
  assert.deepEqual(result.events[1].elements.map(element => element.x), [19, 40]);
  assert.deepEqual(result.events[1].files, ['fileA']);
  assert.deepEqual(result.events[2].files, ['fileA']);

  assert.deepEqual(result.observations, {
    first: [true, false, false, true],
    second: [true, false, false, true],
  });
});

test('preserveElementIds passes the original array and explicit converter option', () => {
  const elements = [{id: 'stable-id', type: 'rectangle'}];
  const converted = [{id: 'stable-id', type: 'rectangle', version: 2}];
  let calls = 0;
  const result = preserveElementIds((received, options) => {
    calls++;
    assert.equal(received, elements);
    assert.deepEqual(options, {regenerateIds: false});
    return converted;
  }, elements);

  assert.equal(calls, 1);
  assert.equal(result, converted);
  assert.equal(result[0].id, 'stable-id');
});
