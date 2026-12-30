import assert from 'node:assert/strict';
import test from 'node:test';
import {validatePasteClosure} from './paste-closure.mjs';

function elements(prefix) {
  const ids = Object.fromEntries(['boxA', 'textA', 'boxB', 'textB'].map(name => [name, `${prefix}-${name}`]));
  const groups = {outer: `${prefix}-group-outer`, inner: `${prefix}-group-inner`};
  return {
    ids,
    groups,
    values: [
      {id: ids.boxA, type: 'rectangle', groupIds: [groups.outer], isDeleted: false,
        boundElements: [{id: ids.textA, type: 'text'}]},
      {id: ids.textA, type: 'text', text: 'same label', groupIds: [groups.outer], isDeleted: false,
        containerId: ids.boxA, boundElements: []},
      {id: ids.boxB, type: 'rectangle', groupIds: [groups.outer, groups.inner], isDeleted: false,
        boundElements: [{id: ids.textB, type: 'text'}]},
      {id: ids.textB, type: 'text', text: 'same label', groupIds: [groups.outer, groups.inner], isDeleted: false,
        containerId: ids.boxB, boundElements: []},
    ],
  };
}

function correspondence(source, copy) {
  return {
    [source.ids.boxA]: copy.ids.boxA,
    [source.ids.textA]: copy.ids.textA,
    [source.ids.boxB]: copy.ids.boxB,
    [source.ids.textB]: copy.ids.textB,
  };
}

function validate(source, before, copy, map, previousPastes = []) {
  return validatePasteClosure({sourceSelection: source.values, destinationBefore: before,
    observedCopies: copy, correspondence: map, previousPastes});
}

test('accepts permuted copies with nested shared groups and multiple reciprocal text pairs', () => {
  const source = elements('source');
  const copy = elements('copy');
  // Explicit correspondence, not array position or text labels, pairs every object.
  const result = validate(source, [{id: 'existing', type: 'ellipse', groupIds: ['kept-group']}],
    [copy.values[3], copy.values[0], copy.values[2], copy.values[1]], correspondence(source, copy));
  assert.equal(result.elements.length, 4);
  assert.equal(result.elementMap.get(source.ids.boxA), copy.ids.boxA);
  assert.equal(result.elementMap.get(source.ids.textB), copy.ids.textB);
  assert.equal(result.groupMap.get(source.groups.inner), copy.groups.inner);
});

test('rejects an observed link that reaches an original element', () => {
  const source = elements('source');
  const copy = elements('copy');
  const malformed = structuredClone(copy.values);
  malformed.find(element => element.id === copy.ids.boxA).boundElements[0].id = source.ids.textA;
  assert.throws(() => validate(source, [], malformed, correspondence(source, copy)));
});

test('rejects tombstones in source or observed copies', () => {
  const source = elements('source');
  const copy = elements('copy');
  const tombstoned = structuredClone(copy.values);
  tombstoned[0].isDeleted = true;
  assert.throws(() => validate(source, [], tombstoned, correspondence(source, copy)));
  const deletedSource = structuredClone(source);
  deletedSource.values[0].isDeleted = true;
  assert.throws(() => validate(deletedSource, [], copy.values, correspondence(source, copy)));
});

test('rejects duplicate destination IDs and group IDs', () => {
  const source = elements('source');
  const copy = elements('copy');
  const duplicate = structuredClone(copy.values);
  duplicate[1].id = duplicate[0].id;
  assert.throws(() => validate(source, [], duplicate, correspondence(source, copy)));
  const duplicateGroups = structuredClone(copy.values);
  duplicateGroups[2].groupIds = [copy.groups.outer, copy.groups.outer];
  assert.throws(() => validate(source, [], duplicateGroups, correspondence(source, copy)));
});

test('rejects IDs already present in destination before paste', () => {
  const source = elements('source');
  const copy = elements('copy');
  assert.throws(() => validate(source, [{id: copy.ids.boxA, type: 'rectangle', groupIds: []}],
    copy.values, correspondence(source, copy)));
  assert.throws(() => validate(source, [{id: 'old', type: 'rectangle', groupIds: [copy.groups.inner]}],
    copy.values, correspondence(source, copy)));
});

test('rejects copied group identities reused from destination or an earlier paste', () => {
  const source = elements('source');
  const copy = elements('copy');
  const destination = [{id: 'existing', type: 'ellipse', groupIds: [copy.groups.outer]}];
  assert.throws(() => validate(source, destination, copy.values, correspondence(source, copy)));
  assert.throws(() => validate(source, [], copy.values, correspondence(source, copy), [
    [{id: 'earlier', type: 'rectangle', groupIds: [copy.groups.inner]}],
  ]));
});

test('rejects duplicate destination IDs and IDs reused across consecutive pastes', () => {
  const source = elements('source');
  const first = elements('copy-one');
  const second = elements('copy-one');
  assert.doesNotThrow(() => validate(source, [], first.values, correspondence(source, first)));
  assert.throws(() => validate(source, first.values, first.values, correspondence(source, first)));
  assert.throws(() => validate(source, [], second.values, correspondence(source, second), [first.values]));
});

test('rejects nonreciprocal or external container links', () => {
  const source = elements('source');
  const copy = elements('copy');
  const broken = structuredClone(copy.values);
  broken.find(element => element.id === copy.ids.textB).containerId = 'outside';
  assert.throws(() => validate(source, [], broken, correspondence(source, copy)));
  const missingBacklink = structuredClone(copy.values);
  missingBacklink.find(element => element.id === copy.ids.boxB).boundElements = [];
  assert.throws(() => validate(source, [], missingBacklink, correspondence(source, copy)));
});
