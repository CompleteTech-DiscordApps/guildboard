import assert from 'node:assert/strict';
import test from 'node:test';
import {compareSceneChangeFootprint} from './scene-change-footprint.mjs';

function element(id, overrides = {}) {
  return {id, type: 'rectangle', x: 0, y: 0, width: 10, height: 10, version: 1, isDeleted: false, ...overrides};
}

function emptyFootprint() {
  return {added: [], missing: [], tombstoneTransitions: [], geometryChanges: [], typeChanges: [], versionOnly: [], orderChanges: []};
}

test('empty scenes have no footprint', () => {
  assert.deepEqual(compareSceneChangeFootprint({elements: []}, {elements: []}), emptyFootprint());
});

test('reports simultaneous insertion and missing entries by stable ID', () => {
  assert.deepEqual(compareSceneChangeFootprint(
    {elements: [element('kept'), element('removed')]},
    {elements: [element('inserted'), element('kept')]},
  ), {
    ...emptyFootprint(),
    added: ['inserted'],
    missing: ['removed'],
  });
});

test('reports tombstone transitions separately from missing entries', () => {
  assert.deepEqual(compareSceneChangeFootprint(
    {elements: [element('deleted'), element('restored', {isDeleted: true})]},
    {elements: [element('deleted', {isDeleted: true}), element('restored')]},
  ), {
    ...emptyFootprint(),
    tombstoneTransitions: [
      {id: 'deleted', from: false, to: true},
      {id: 'restored', from: true, to: false},
    ],
  });
});

test('movement with a version bump is geometry change, not version-only churn', () => {
  assert.deepEqual(compareSceneChangeFootprint(
    {elements: [element('moving')]},
    {elements: [element('moving', {x: 4, version: 2})]},
  ), {
    ...emptyFootprint(),
    geometryChanges: [{id: 'moving', fields: ['x']}],
  });
});

test('reports version-only churn and captured type changes', () => {
  assert.deepEqual(compareSceneChangeFootprint(
    {elements: [element('versioned'), element('typed')]},
    {elements: [element('versioned', {version: 8}), element('typed', {type: 'ellipse'})]},
  ), {
    ...emptyFootprint(),
    typeChanges: [{id: 'typed', from: 'rectangle', to: 'ellipse'}],
    versionOnly: ['versioned'],
  });
});

test('frozen inputs are read without mutation', () => {
  const previousElements = Object.freeze([Object.freeze(element('a')), Object.freeze(element('b'))]);
  const currentElements = Object.freeze([Object.freeze(element('b')), Object.freeze(element('a'))]);
  const previous = Object.freeze({elements: previousElements});
  const current = Object.freeze({elements: currentElements});
  assert.deepEqual(compareSceneChangeFootprint(previous, current).orderChanges, [
    {id: 'a', from: 0, to: 1},
    {id: 'b', from: 1, to: 0},
  ]);
  assert.deepEqual(previousElements.map(item => item.id), ['a', 'b']);
  assert.deepEqual(currentElements.map(item => item.id), ['b', 'a']);
});

test('pure reorder is reported among surviving IDs only', () => {
  const result = compareSceneChangeFootprint(
    {elements: [element('a'), element('b'), element('c')]},
    {elements: [element('c'), element('a'), element('b')]},
  );
  assert.deepEqual(result.orderChanges, [
    {id: 'a', from: 0, to: 1},
    {id: 'b', from: 1, to: 2},
    {id: 'c', from: 2, to: 0},
  ]);
  assert.deepEqual(result.geometryChanges, []);
  assert.deepEqual(result.versionOnly, []);
});

test('inserting an element does not shift the reported order of survivors', () => {
  const result = compareSceneChangeFootprint(
    {elements: [element('a'), element('b'), element('c')]},
    {elements: [element('a'), element('inserted'), element('b'), element('c')]},
  );
  assert.deepEqual(result.added, ['inserted']);
  assert.deepEqual(result.orderChanges, []);
});

test('rejects repeated IDs in either sample', () => {
  assert.throws(() => compareSceneChangeFootprint(
    {elements: [element('same'), element('same')]}, {elements: []},
  ), /repeated element id/);
  assert.throws(() => compareSceneChangeFootprint(
    {elements: []}, {elements: [element('same'), element('same')]},
  ), /repeated element id/);
});

test('rejects malformed coordinates in either sample', () => {
  for (const value of [NaN, Infinity, '1', null]) {
    assert.throws(() => compareSceneChangeFootprint(
      {elements: [element('bad', {x: value})]}, {elements: []},
    ), /malformed x/);
  }
  assert.throws(() => compareSceneChangeFootprint(
    {elements: []}, {elements: [element('bad', {height: Number.NEGATIVE_INFINITY})]},
  ), /malformed height/);
});
