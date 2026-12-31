import assert from 'node:assert/strict';
import test from 'node:test';
import {remapClosedSelection} from './scene-clipboard-repeat.mjs';

function selection() {
  return [
    {id: 'source-box', type: 'rectangle', groupIds: ['source-group', 'source-group'],
      boundElements: [{id: 'source-text', type: 'text'}]},
    {id: 'source-text', type: 'text', groupIds: ['source-group'], containerId: 'source-box'},
  ];
}

function ids(...values) {
  let index = 0;
  return () => {
    assert.ok(index < values.length, 'the injected allocator must have enough IDs');
    return values[index++];
  };
}

function assertCopy(copy, source) {
  assert.equal(copy.elements.length, source.length);
  const byType = Object.fromEntries(copy.elements.map(element => [element.type, element]));
  const box = byType.rectangle;
  const text = byType.text;
  assert.notEqual(box.id, 'source-box');
  assert.notEqual(text.id, 'source-text');
  assert.equal(box.boundElements[0].id, text.id);
  assert.equal(text.containerId, box.id);
  assert.deepEqual(box.groupIds, [text.groupIds[0]]);
  assert.equal(new Set(box.groupIds).size, box.groupIds.length);
  assert.ok(!['source-group'].includes(box.groupIds[0]));
  assert.equal(copy.mapping.get('source-box'), box.id);
  assert.equal(copy.mapping.get('source-text'), text.id);
  assert.equal(copy.mapping.get('source-group'), box.groupIds[0]);
}

test('each paste gets a complete independent identity map and preserves shared references', () => {
  const source = selection();
  const first = remapClosedSelection(source, ids('paste-a-box', 'paste-a-group', 'paste-a-text'));
  const second = remapClosedSelection(source, ids('paste-b-box', 'paste-b-group', 'paste-b-text'));

  assertCopy(first, source);
  assertCopy(second, source);
  for (const element of first.elements) {
    assert.ok(!second.elements.some(other => other.id === element.id));
    assert.ok(!second.elements.some(other => other.groupIds.includes(first.mapping.get('source-group'))));
  }
  assert.notEqual(first.mapping.get('source-group'), second.mapping.get('source-group'));
});

test('allocator collisions with live or deleted IDs are rejected', () => {
  const source = selection();
  for (const unavailableId of ['live-id', 'deleted-id']) {
    assert.throws(() => remapClosedSelection(source, () => unavailableId, [unavailableId]), /collision/);
  }
  assert.deepEqual(source, selection());
});

test('source element and group IDs are also forbidden allocator results', () => {
  const source = selection();
  for (const sourceId of ['source-box', 'source-text', 'source-group']) {
    assert.throws(() => remapClosedSelection(source, () => sourceId), /collision/);
  }
});

test('repeated group membership is allocated once and remains shared', () => {
  const source = selection();
  const copy = remapClosedSelection(source, ids('box-copy', 'group-copy', 'text-copy'));
  const box = copy.elements.find(element => element.type === 'rectangle');
  const text = copy.elements.find(element => element.type === 'text');

  assert.deepEqual(box.groupIds, ['group-copy']);
  assert.deepEqual(text.groupIds, ['group-copy']);
});

test('shuffled closed selection order keeps internal references within the copy', () => {
  const source = selection().reverse();
  const copy = remapClosedSelection(source, ids('box-copy', 'group-copy', 'text-copy'));
  const box = copy.elements.find(element => element.type === 'rectangle');
  const text = copy.elements.find(element => element.type === 'text');

  assert.equal(box.boundElements[0].id, text.id);
  assert.equal(text.containerId, box.id);
  assert.equal(box.groupIds[0], text.groupIds[0]);
});

test('allocation exhaustion throws without changing the source selection', () => {
  const source = selection();
  const before = structuredClone(source);
  assert.throws(() => remapClosedSelection(source, () => { throw Error('sequence exhausted'); }), /sequence exhausted/);
  assert.deepEqual(source, before);
});

test('failure on the final requested ID exposes no partial result and does not mutate input', () => {
  const source = selection();
  const before = structuredClone(source);
  let count = 0;
  const allocateId = () => {
    count++;
    if (count === 3) throw Error('final allocation failed');
    return `partial-${count}`;
  };

  let result;
  assert.throws(() => { result = remapClosedSelection(source, allocateId); }, /final allocation failed/);
  assert.equal(result, undefined);
  assert.equal(count, 3);
  assert.deepEqual(source, before);
});
