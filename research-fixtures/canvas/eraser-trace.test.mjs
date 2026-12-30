import assert from 'node:assert/strict';
import test from 'node:test';
import {observeEraserTrace} from './eraser-trace.mjs';

const shape = (id, isDeleted = false) => ({id, type: 'rectangle', x: 1, y: 2,
  width: 10, height: 8, version: 1, isDeleted});
const sample = (...elements) => ({elements, viewMode: false, files: []});

test('records first tombstones for a drag crossing two intended shapes', () => {
  const start = [shape('one'), shape('two'), shape('keep'), shape('old', true)];
  const result = observeEraserTrace(start, ['one', 'two'], [
    sample(...start),
    sample(shape('one', true), shape('two'), shape('keep'), shape('old', true)),
    sample(shape('one', true), shape('two', true), shape('keep'), shape('old', true)),
  ]);
  assert.deepEqual(result.targets, [
    {id: 'one', firstTombstoneSample: 1},
    {id: 'two', firstTombstoneSample: 2},
  ]);
  assert.deepEqual(result.preexistingTombstones, ['old']);
  assert.deepEqual(result.unrelatedDeletions, []);
  assert.deepEqual(result.disappearances, []);
  assert.deepEqual(result.revivals, []);
});

test('deduplicates repeated callbacks while retaining later revival and repeated visit evidence', () => {
  const start = [shape('target')];
  const tombstone = sample(shape('target', true));
  const result = observeEraserTrace(start, ['target'], [
    sample(...start), tombstone, structuredClone(tombstone),
    sample(shape('target')), tombstone,
  ]);
  assert.deepEqual(result.targets, [{id: 'target', firstTombstoneSample: 1}]);
  assert.deepEqual(result.revivals, [{id: 'target', sampleIndex: 3}]);
  assert.equal(result.duplicateCallbacks, 1);
});

test('flags deletion of an unrelated element once even when its callback is duplicated', () => {
  const start = [shape('target'), shape('other')];
  const deletion = sample(shape('target'), shape('other', true));
  const result = observeEraserTrace(start, ['target'], [deletion, structuredClone(deletion)]);
  assert.deepEqual(result.unrelatedDeletions, [{id: 'other', sampleIndex: 0}]);
  assert.equal(result.duplicateCallbacks, 1);
});

test('reports disappearance without a tombstone transition', () => {
  const start = [shape('target'), shape('other')];
  const result = observeEraserTrace(start, ['target'], [sample(...start), sample(shape('target')),
    sample(shape('target'))]);
  assert.deepEqual(result.disappearances, [{id: 'other', sampleIndex: 1}]);
  assert.deepEqual(result.targets, [{id: 'target', firstTombstoneSample: null}]);
  assert.deepEqual(result.missingFinalObservation, ['target']);
});

test('keeps an empty gesture and preexisting tombstones separate', () => {
  const start = [shape('live'), shape('old', true)];
  const result = observeEraserTrace(start, [], [sample(...start), sample(...start)]);
  assert.deepEqual(result.targets, []);
  assert.deepEqual(result.preexistingTombstones, ['old']);
  assert.deepEqual(result.unrelatedDeletions, []);
  assert.deepEqual(result.missingFinalObservation, []);
  assert.equal(result.duplicateCallbacks, 1);
});

test('rejects duplicate starting ids and duplicate target ids', () => {
  assert.throws(() => observeEraserTrace([shape('x'), shape('x')], ['x'], []), /unique/);
  assert.throws(() => observeEraserTrace([shape('x')], ['x', 'x'], []), /unique/);
});
