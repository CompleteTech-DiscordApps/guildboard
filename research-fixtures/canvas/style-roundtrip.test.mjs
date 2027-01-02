import assert from 'node:assert/strict';
import test from 'node:test';
import {compareStyleObservations} from './style-roundtrip.mjs';

test('matches repeated text labels by ID across reordering and never returns text', () => {
  const before = [
    {id: 'text-a', type: 'text', text: 'same label', fontSize: 20, textAlign: 'left', strokeColor: '#111111', backgroundColor: 'transparent', fillStyle: 'solid', opacity: 100},
    {id: 'text-b', type: 'text', text: 'same label', fontSize: 32, textAlign: 'center', strokeColor: '#222222', backgroundColor: '#eeeeee', fillStyle: 'solid', opacity: 80},
    {id: 'rect-a', type: 'rectangle', strokeColor: '#333333', backgroundColor: '#ffffff', fillStyle: 'solid', opacity: 100},
  ];
  const after = [
    {...before[1]},
    {...before[2]},
    {...before[0]},
  ];

  const result = compareStyleObservations(before, after);

  assert.deepEqual(result, {addedIds: [], changed: [], duplicateIds: [], missingFields: [], missingIds: [], removedIds: []});
  assert.equal(JSON.stringify(result).includes('same label'), false);
});

test('reports removals, additions, and records without preserved IDs separately', () => {
  const result = compareStyleObservations(
    [{id: 'removed', type: 'rectangle', opacity: 0}, {type: 'text', text: 'private'}],
    [{id: 'added', type: 'ellipse', opacity: 0}, {id: '', type: 'rectangle'}],
  );

  assert.deepEqual(result.removedIds, ['removed']);
  assert.deepEqual(result.duplicateIds, []);
  assert.deepEqual(result.addedIds, ['added']);
  assert.deepEqual(result.missingIds, [{side: 'before', index: 1}, {side: 'after', index: 1}]);
  assert.equal(JSON.stringify(result).includes('private'), false);
});

test('keeps zero-valued style observations and reports absent properties as missing', () => {
  const result = compareStyleObservations(
    [{id: 'zero', type: 'text', fontSize: 0, textAlign: 'left', strokeColor: '#000000', opacity: 0}],
    [{id: 'zero', type: 'text', fontSize: 0, textAlign: 'center', strokeColor: '#000000', opacity: 0}],
  );

  assert.deepEqual(result.changed, [{id: 'zero', field: 'textAlign', before: 'left', after: 'center'}]);
  assert.deepEqual(result.duplicateIds, []);
  assert.deepEqual(result.missingFields, [
    {id: 'zero', side: 'before', field: 'backgroundColor'},
    {id: 'zero', side: 'after', field: 'backgroundColor'},
    {id: 'zero', side: 'before', field: 'fillStyle'},
    {id: 'zero', side: 'after', field: 'fillStyle'},
  ]);
});

test('finds a style-only change while geometry stays outside the comparison', () => {
  const before = {id: 'shape', type: 'rectangle', x: 1, y: 2, width: 30, height: 40, strokeColor: '#111111', backgroundColor: '#eeeeee', fillStyle: 'solid', opacity: 100};
  const after = {...before, strokeColor: '#444444'};

  const result = compareStyleObservations([before], [after]);

  assert.deepEqual(result.changed, [{id: 'shape', field: 'strokeColor', before: '#111111', after: '#444444'}]);
  assert.deepEqual(result.duplicateIds, []);
  assert.equal(JSON.stringify(result).includes('width'), false);
  assert.equal(JSON.stringify(result).includes('height'), false);
});

test('skips ambiguous duplicate IDs and reports them without inspecting contents', () => {
  const result = compareStyleObservations(
    [{id: 'duplicate', type: 'text', text: 'first', fontSize: 12}, {id: 'duplicate', type: 'text', text: 'second', fontSize: 14}],
    [{id: 'duplicate', type: 'text', text: 'third', fontSize: 16}],
  );

  assert.deepEqual(result.duplicateIds, ['duplicate']);
  assert.deepEqual(result.changed, []);
  assert.equal(JSON.stringify(result).includes('first'), false);
  assert.equal(JSON.stringify(result).includes('second'), false);
  assert.equal(JSON.stringify(result).includes('third'), false);
});
