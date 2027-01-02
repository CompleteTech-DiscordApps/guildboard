import assert from 'node:assert/strict';
import test from 'node:test';
import {observeCanvasConversion} from './canvas-conversion-fidelity.mjs';

const scene = () => [
  {id: 'note-box', type: 'rectangle', x: 1, y: 2, groupIds: ['g-note']},
  {id: 'note-text', type: 'text', text: 'synthetic note', containerId: 'note-box', groupIds: ['g-note']},
  {id: 'picture', type: 'image', fileId: 'asset-a', groupIds: ['g-media']},
];

const clean = result => {
  assert.deepEqual(result.missingIds, []);
  assert.deepEqual(result.repeatedIds, []);
  assert.deepEqual(result.unexpectedIds, []);
  assert.deepEqual(result.reassignedIdentities, []);
  assert.deepEqual(result.brokenReferences.before, []);
  assert.deepEqual(result.brokenReferences.after, []);
  assert.equal(result.inputMutated, false);
};

test('clean conversion inventories order, groups, note container and file reference', () => {
  const input = scene();
  const result = observeCanvasConversion(elements => structuredClone(elements), input,
    {'asset-a': {synthetic: true}});

  clean(result);
  assert.deepEqual(result.before.order, [0, 1, 2]);
  assert.deepEqual(result.before.groupMemberships, [[0], [0], [1]]);
  assert.deepEqual(result.before.noteContainers, [{elementIndex: 1, targetIndex: 0}]);
  assert.deepEqual(result.before.imageFileReferences, [
    {elementIndex: 2, present: true, fileOrdinal: 0},
  ]);
  assert.deepEqual(result.after, result.before);
  assert.equal(result.orderChanged, false);
});

test('reorder is reported separately and does not imply identity reassignment', () => {
  const input = scene();
  const result = observeCanvasConversion(elements => [elements[2], elements[0], elements[1]],
    input, {'asset-a': {synthetic: true}});

  clean(result);
  assert.equal(result.orderChanged, true);
  assert.deepEqual(result.after.order, [2, 0, 1]);
});

test('dropping a grouped child reports a missing identity without false reference failures', () => {
  const input = [...scene(), {id: 'group-child', type: 'ellipse', groupIds: ['g-note']}];
  const result = observeCanvasConversion(elements => elements.slice(0, 3),
    input, {'asset-a': {synthetic: true}});

  assert.deepEqual(result.missingIds, [3]);
  assert.deepEqual(result.brokenReferences.before, []);
  assert.deepEqual(result.brokenReferences.after, []);
  assert.deepEqual(result.after.noteContainers, [{elementIndex: 1, targetIndex: 0}]);
});

test('repeated output IDs are reported independently from unexpected identities', () => {
  const input = scene().slice(0, 2);
  const result = observeCanvasConversion(elements => [
    elements[0], {...elements[1], id: elements[0].id},
  ], input);

  assert.deepEqual(result.repeatedIds, [1]);
  assert.deepEqual(result.missingIds, [0, 1]);
  assert.deepEqual(result.unexpectedIds, []);
});

test('regenerated identities are detected while consistently remapped references remain sound', () => {
  const input = scene();
  const result = observeCanvasConversion(elements => elements.map(element => ({
    ...element,
    id: `${element.id}-new`,
    ...(element.containerId ? {containerId: 'note-box-new'} : {}),
    ...(element.groupIds ? {groupIds: element.groupIds.map(id => `${id}-new`)} : {}),
  })), input, {'asset-a': {synthetic: true}});

  assert.deepEqual(result.missingIds, [0, 1, 2]);
  assert.deepEqual(result.unexpectedIds, [0, 1, 2]);
  assert.deepEqual(result.reassignedIdentities, [
    {sourceIndex: 0, outputIndex: 0},
    {sourceIndex: 1, outputIndex: 1},
    {sourceIndex: 2, outputIndex: 2},
  ]);
  assert.deepEqual(result.brokenReferences.after, []);
  assert.equal(result.inputMutated, false);
  assert.equal(result.orderChanged, false);
});

test('in-place nested group mutation is detected without retaining element content', () => {
  const input = scene();
  const result = observeCanvasConversion(elements => {
    elements[1].groupIds.push('g-extra');
    return elements;
  }, input, {'asset-a': {synthetic: true}});

  assert.equal(result.inputMutated, true);
  assert.deepEqual(result.before.groupMemberships, [[0], [0], [1]]);
  assert.deepEqual(result.after.groupMemberships, [[0], [0, 1], [2]]);
  assert.equal(Object.hasOwn(result, 'elements'), false);
  assert.equal(Object.hasOwn(result, 'files'), false);
});

test('ambiguous source IDs are listed by position and excluded from identity mapping', () => {
  const input = [
    {id: 'same', type: 'rectangle', groupIds: ['g']},
    {id: 'same', type: 'text', groupIds: ['g']},
  ];
  const result = observeCanvasConversion(elements => structuredClone(elements), input);

  assert.deepEqual(result.ambiguousSourceIds, [0, 1]);
  assert.deepEqual(result.missingIds, [0, 1]);
  assert.deepEqual(result.unexpectedIds, [0, 1]);
  assert.deepEqual(result.after.order, [null, null]);
});

test('broken note and image references are distinct from identity failures', () => {
  const input = [
    {id: 'note', type: 'text', containerId: 'missing-box'},
    {id: 'image', type: 'image', fileId: 'missing-file'},
  ];
  const result = observeCanvasConversion(elements => structuredClone(elements), input, {});

  clean({...result, brokenReferences: {before: [], after: []}});
  assert.deepEqual(result.brokenReferences.before, [
    {elementIndex: 0, kind: 'note-container'},
    {elementIndex: 1, kind: 'image-file'},
  ]);
  assert.deepEqual(result.brokenReferences.after, result.brokenReferences.before);
});

test('diagnostics are deterministic and contain no scene payload or raw identifiers', () => {
  const run = () => observeCanvasConversion(elements => elements.map(element => ({
    ...element, id: `${element.id}-fresh`,
  })), scene(), {'asset-a': {synthetic: true}});
  const first = run();
  const second = run();

  assert.deepEqual(first, second);
  const serialized = JSON.stringify(first);
  for (const value of ['synthetic note', 'note-box', 'note-text', 'picture', 'asset-a']) {
    assert.equal(serialized.includes(value), false);
  }
});

test('file reference ordinals expose reassignment between existing assets', () => {
  const input = [
    {id: 'image-a', type: 'image', fileId: 'asset-a'},
    {id: 'image-b', type: 'image', fileId: 'asset-b'},
  ];
  const files = {'asset-a': {}, 'asset-b': {}};
  const result = observeCanvasConversion(elements => elements.map((element, index) => ({
    ...element, fileId: index === 0 ? 'asset-b' : 'asset-a',
  })), input, files);

  assert.deepEqual(result.before.imageFileReferences, [
    {elementIndex: 0, present: true, fileOrdinal: 0},
    {elementIndex: 1, present: true, fileOrdinal: 1},
  ]);
  assert.deepEqual(result.after.imageFileReferences, [
    {elementIndex: 0, present: true, fileOrdinal: 1},
    {elementIndex: 1, present: true, fileOrdinal: 0},
  ]);
  assert.equal(JSON.stringify(result).includes('asset-a'), false);
});

test('unknown identity mappings do not claim an observed reorder', () => {
  const result = observeCanvasConversion(elements => elements.map(element => ({
    ...element, id: `${element.id}-fresh`,
  })), [{id: 'old', type: 'rectangle'}]);

  assert.deepEqual(result.after.order, [null]);
  assert.equal(result.orderChanged, false);
});

test('preserved IDs are excluded from shape based reassignment pairing', () => {
  const input = [
    {id: 'a', type: 'rectangle'},
    {id: 'b', type: 'rectangle', x: 1},
  ];
  const result = observeCanvasConversion(elements => [
    {...elements[0], x: 1},
    {id: elements[1].id, type: elements[1].type},
  ], input);

  assert.deepEqual(result.missingIds, []);
  assert.deepEqual(result.unexpectedIds, []);
  assert.deepEqual(result.reassignedIdentities, []);
});
