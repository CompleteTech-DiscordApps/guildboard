// Synthetic regressions for the documented keyboard Undo observations.
import assert from 'node:assert/strict';
import test from 'node:test';
import {summarizeUndoObservations} from './undo-observations.mjs';

function observation(method, activation, {after = ['baseline', 'edit'], focusBefore = 'Undo',
  focusAfter = 'Undo', preparationComplete = true, focusComplete = true} = {}) {
  return {method, activation, preparedIds: ['edit'], baselineIds: ['baseline'],
    beforeIds: ['baseline', 'edit'], afterIds: after, preparationComplete, focusComplete,
    focusBefore, focusAfter};
}

test('keeps programmatic focus distinct from ordinary navigation and records Enter and Space separately', () => {
  const result = summarizeUndoObservations([
    observation('programmatic', 'Enter', {after: ['baseline', 'edit'], focusAfter: 'body'}),
    observation('Tab', 'Enter', {after: ['baseline'], focusAfter: 'body'}),
    observation('Shift+Tab', 'Enter', {after: ['baseline'], focusAfter: 'body'}),
    observation('Tab', 'Space'),
    observation('Shift+Tab', 'Space'),
  ]);
  assert.deepEqual(result.observations.map(row => [row.method, row.activation,
    row.preparedChangeRemoved, row.focusEndedAt]), [
    ['programmatic', 'Enter', false, 'body'],
    ['Tab', 'Enter', true, 'body'],
    ['Shift+Tab', 'Enter', true, 'body'],
    ['Tab', 'Space', false, 'Undo'],
    ['Shift+Tab', 'Space', false, 'Undo'],
  ]);
});

test('shortcut reports removal independently and leaves unobserved focus unknown', () => {
  const shortcut = observation('shortcut', 'Control+z', {after: ['baseline'], focusComplete: false, focusAfter: null});
  const [row] = summarizeUndoObservations([shortcut]).observations;
  assert.equal(row.preparedChangeRemoved, true);
  assert.equal(row.baselinePreserved, true);
  assert.equal(row.focusChanged, null);
  assert.equal(row.focusEndedAt, null);
});

test('focus-only change does not count as removal', () => {
  const [row] = summarizeUndoObservations([
    observation('programmatic', 'Enter', {focusAfter: 'body'}),
  ]).observations;
  assert.equal(row.preparedChangeRemoved, false);
  assert.equal(row.focusChanged, true);
});

test('partial disappearance of a multi-ID prepared change is not reported as complete removal', () => {
  const entry = observation('Tab', 'Enter', {after: ['baseline', 'second-edit']});
  entry.preparedIds = ['edit', 'second-edit'];
  entry.beforeIds = ['baseline', 'edit', 'second-edit'];
  const [row] = summarizeUndoObservations([entry]).observations;
  assert.equal(row.preparedChangeRemoved, false);
  assert.deepEqual(row.preparedIdsRemoved, ['edit']);
  assert.deepEqual(row.preparedIdsRemaining, ['second-edit']);
});

test('reports a prepared change removal separately from an unrelated disappearing element', () => {
  const entry = observation('Tab', 'Enter', {after: ['baseline', 'other']});
  entry.beforeIds = ['baseline', 'edit', 'other', 'unrelated'];
  const [row] = summarizeUndoObservations([entry]).observations;
  assert.equal(row.preparedChangeRemoved, true);
  assert.deepEqual(row.unrelatedRemoved, ['unrelated']);
  assert.equal(row.baselinePreserved, true);
});

test('flags absent preparation and incomplete focus evidence without inferring success', () => {
  const entry = observation('programmatic', 'Enter', {after: ['baseline'], preparationComplete: false,
    focusComplete: false, focusAfter: null});
  const [row] = summarizeUndoObservations([entry]).observations;
  assert.equal(row.preparedChangeRemoved, null);
  assert.equal(row.focusChanged, null);
  assert.equal(row.focusEndedAt, null);
});

test('duplicate observations with conflicting outcomes are retained and flagged', () => {
  const result = summarizeUndoObservations([
    observation('Tab', 'Enter', {after: ['baseline'], focusAfter: 'body'}),
    observation('Tab', 'Enter', {after: ['baseline', 'edit'], focusAfter: 'Undo'}),
  ]);
  assert.deepEqual(result.observations.map(row => row.preparedChangeRemoved), [true, false]);
  assert.deepEqual(result.duplicates, [{key: 'Tab:Enter', count: 2, inconsistent: true}]);
});

test('rejects malformed observation structure rather than guessing', () => {
  assert.throws(() => summarizeUndoObservations({}), TypeError);
  assert.throws(() => summarizeUndoObservations([observation('Tab', 'Enter', {after: ['baseline', 'edit', 'edit']})]),
    /afterIds must contain unique IDs/);
});
