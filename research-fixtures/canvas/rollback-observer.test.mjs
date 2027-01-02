import assert from 'node:assert/strict';
import {test} from 'node:test';
import {inspectCompoundRollback} from './rollback-observer.mjs';

const GROUP = 'group-1';
const member = (id, type, groupIds = [], extra = {}) => ({
  id, type, x: 10, y: 20, width: 30, height: 40, text: null,
  groupIds, isDeleted: false, ...extra,
});
const control = member('control', 'ellipse', [], {x: 200});
const tombstone = member('deleted', 'rectangle', [], {isDeleted: true});

function scenes(direction = 'group') {
  const before = [
    member('shape-a', 'rectangle', direction === 'ungroup' ? [GROUP] : []),
    member('text-a', 'text', direction === 'ungroup' ? [GROUP] : [], {text: 'note'}),
    member('shape-b', 'ellipse', direction === 'ungroup' ? [GROUP] : []),
    structuredClone(control), structuredClone(tombstone),
  ];
  const staged = structuredClone(before);
  for (const element of staged.slice(0, 3)) {
    element.groupIds = direction === 'group' ? [GROUP] : [];
  }
  return {before, staged, rollback: structuredClone(before)};
}

function validInput(direction = 'group') {
  const phases = scenes(direction);
  return {
    ...phases,
    callbacks: [
      {phase: 'staged', elements: structuredClone(phases.staged)},
      {phase: 'rollback', elements: structuredClone(phases.rollback)},
    ],
  };
}

const discrepancies = result => result.phases.flatMap(({phase, discrepancies: found}) =>
  found.map(category => `${phase}:${category}`));

test('accepts grouping and ungrouping when both complete transitions are observed', () => {
  for (const direction of ['group', 'ungroup']) {
    const result = inspectCompoundRollback(validInput(direction));
    assert.deepEqual(discrepancies(result), []);
    assert.deepEqual(Object.keys(result), ['phases']);
  }
});

test('checks each callback against its labeled complete phase', () => {
  const input = validInput();
  input.callbacks[0].phase = 'rollback';
  const result = inspectCompoundRollback(input);
  assert.ok(discrepancies(result).includes('rollback:scene_mismatch'));
  assert.ok(discrepancies(result).includes('staged:missing_transition'));
});

test('accepts unchanged duplicate callbacks without losing transition evidence', () => {
  const input = validInput();
  input.callbacks = [
    {phase: 'before', elements: structuredClone(input.before)},
    {phase: 'before', elements: structuredClone(input.before)},
    {phase: 'staged', elements: structuredClone(input.staged)},
    {phase: 'staged', elements: structuredClone(input.staged)},
    {phase: 'rollback', elements: structuredClone(input.rollback)},
    {phase: 'rollback', elements: structuredClone(input.rollback)},
  ];
  assert.deepEqual(discrepancies(inspectCompoundRollback(input)), []);
});

test('flags a temporary partial rollback even when the last scene matches', () => {
  const input = validInput();
  const partial = structuredClone(input.rollback);
  partial.find(element => element.id === 'text-a').groupIds = [GROUP];
  input.callbacks.splice(1, 0, {phase: 'rollback', elements: partial});
  const result = inspectCompoundRollback(input);
  assert.ok(discrepancies(result).includes('rollback:partial_rollback'));
  assert.deepEqual(input.callbacks.at(-1).elements, input.rollback);
});

test('reports an omitted tombstone in a callback', () => {
  const input = validInput();
  input.callbacks[0].elements = input.callbacks[0].elements.filter(element => !element.isDeleted);
  assert.ok(discrepancies(inspectCompoundRollback(input)).includes('staged:omitted_tombstone'));
});

test('requires callback evidence for both transitions', () => {
  const input = validInput();
  input.callbacks = [];
  const found = discrepancies(inspectCompoundRollback(input));
  assert.ok(found.includes('staged:missing_transition'));
  assert.ok(found.includes('rollback:missing_transition'));
});

test('reports unrelated control drift independently of member changes', () => {
  const input = validInput();
  input.callbacks[0].elements.find(element => element.id === 'control').x++;
  assert.ok(discrepancies(inspectCompoundRollback(input)).includes('staged:unrelated_control_drift'));
});

test('rejects a control that drifts between independent phase observations', () => {
  const input = validInput();
  input.staged.find(element => element.id === 'control').x++;
  input.callbacks[0].elements = structuredClone(input.staged);
  assert.ok(discrepancies(inspectCompoundRollback(input)).includes('staged:unrelated_control_drift'));
});

test('returns only bounded phase and discrepancy categories for malformed input', () => {
  const input = validInput();
  input.callbacks[0].elements.push(...Array.from({length: 200}, (_, index) => member(`extra-${index}`, 'rectangle')));
  const result = inspectCompoundRollback(input);
  assert.deepEqual(Object.keys(result), ['phases']);
  assert.ok(result.phases.every(entry => Object.keys(entry).every(key => ['phase', 'discrepancies'].includes(key))));
  assert.ok(discrepancies(result).includes('staged:invalid_observation'));
  assert.ok(!JSON.stringify(result).includes('shape-a'));
});

test('reports invalid_observation for a null input', () => {
  assert.ok(discrepancies(inspectCompoundRollback(null)).includes('before:invalid_observation'));
});

test('reports invalid_observation for a non-array phase scene', () => {
  const input = validInput();
  input.before = {};
  assert.ok(discrepancies(inspectCompoundRollback(input)).includes('before:invalid_observation'));
});

test('reports invalid_observation for a non-array callbacks value', () => {
  const input = validInput();
  input.callbacks = {};
  assert.ok(discrepancies(inspectCompoundRollback(input)).includes('staged:invalid_observation'));
});

test('reports invalid_observation when callbacks exceed the limit', () => {
  const input = validInput();
  input.callbacks = Array.from({length: 301}, () => ({phase: 'staged', elements: structuredClone(input.staged)}));
  assert.ok(discrepancies(inspectCompoundRollback(input)).includes('staged:invalid_observation'));
});
