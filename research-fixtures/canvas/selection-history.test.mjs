import assert from 'node:assert/strict';
import test from 'node:test';
import { SelectionHistory } from './selection-history.mjs';

const id = (tail) => `00000000-0000-4000-8000-${tail.padStart(12, '0')}`;
const element = (tail, index, fields = {}) => ({ id: id(tail), index, isDeleted: false, ...fields });

test('back and forward resolve selections in current remote layer order', () => {
  const history = new SelectionHistory();
  history.refresh({ boardId: 'board-a', accessContext: 'writer', scene: [element('1', 'a0'), element('2', 'a1'), element('3', 'a2')] });
  history.record([id('1')]);
  history.record([id('2'), id('3')]);
  history.refresh({ boardId: 'board-a', accessContext: 'writer', scene: [element('1', 'a2'), element('2', 'a0'), element('3', 'a1')] });
  assert.deepEqual(history.back(), [id('1')]);
  assert.deepEqual(history.forward(), [id('2'), id('3')]);
});

test('refresh permanently prunes vanished IDs and wholly vanished entries', () => {
  const history = new SelectionHistory();
  history.refresh({ boardId: 'board-a', accessContext: 'writer', scene: [element('1', 'a0'), element('2', 'a1')] });
  history.record([id('1')]);
  history.record([id('2')]);
  history.refresh({ boardId: 'board-a', accessContext: 'writer', scene: [] });
  assert.deepEqual(history.current(), []);
  assert.deepEqual(history.back(), []);
  assert.deepEqual(history.back(), []);
  history.refresh({ boardId: 'board-a', accessContext: 'writer', scene: [element('1', 'a0'), element('2', 'a1')] });
  assert.deepEqual(history.forward(), []);
  assert.deepEqual(history.forward(), []);
});

test('intentional empty selection is a navigable history entry', () => {
  const history = new SelectionHistory();
  history.refresh({ boardId: 'board-a', accessContext: 'writer', scene: [element('1', 'a0')] });
  history.record([id('1')]);
  history.record([]);
  assert.deepEqual(history.current(), []);
  assert.deepEqual(history.back(), [id('1')]);
  assert.deepEqual(history.forward(), []);
});

test('equivalent sets collapse regardless of input order and duplicates', () => {
  const history = new SelectionHistory();
  history.refresh({ boardId: 'board-a', accessContext: 'writer', scene: [element('1', 'a0'), element('2', 'a1'), element('3', 'a2')] });
  history.record([id('1')]);
  history.record([id('2'), id('3')]);
  history.record([id('3'), id('2'), id('2')]);
  assert.deepEqual(history.back(), [id('1')]);
});

test('recording after back discards forward history', () => {
  const history = new SelectionHistory();
  history.refresh({ boardId: 'board-a', accessContext: 'writer', scene: [element('1', 'a0'), element('2', 'a1'), element('3', 'a2')] });
  history.record([id('1')]);
  history.record([id('2')]);
  history.record([id('3')]);
  history.back();
  history.record([id('1'), id('3')]);
  assert.deepEqual(history.forward(), [id('1'), id('3')]);
});

test('smaller configured bound evicts oldest selection entries', () => {
  const history = new SelectionHistory({ limit: 3 });
  history.refresh({ boardId: 'board-a', accessContext: 'writer', scene: [element('1', 'a0'), element('2', 'a1'), element('3', 'a2'), element('4', 'a3')] });
  history.record([id('1')]);
  history.record([id('2')]);
  history.record([id('3')]);
  history.record([id('4')]);
  assert.deepEqual(history.back(), [id('3')]);
  assert.deepEqual(history.back(), [id('2')]);
  assert.deepEqual(history.back(), [id('2')]);
});

test('board and access-context changes reset history despite matching IDs', () => {
  const history = new SelectionHistory();
  const scene = [element('1', 'a0')];
  history.refresh({ boardId: 'board-a', accessContext: 'writer', scene });
  history.record([id('1')]);
  history.record([]);
  history.refresh({ boardId: 'board-b', accessContext: 'writer', scene });
  assert.deepEqual(history.current(), []);
  assert.deepEqual(history.back(), []);
  history.record([id('1')]);
  history.refresh({ boardId: 'board-b', accessContext: 'viewer', scene });
  assert.deepEqual(history.current(), []);
  assert.deepEqual(history.back(), []);
});

test('stored IDs and returned arrays are detached from caller arrays', () => {
  const history = new SelectionHistory();
  const scene = [element('1', 'a0'), element('2', 'a1')];
  history.refresh({ boardId: 'board-a', accessContext: 'writer', scene });
  const selected = [id('1')];
  history.record(selected);
  selected.push(id('2'));
  const first = history.current();
  first.push(id('2'));
  assert.deepEqual(history.current(), [id('1')]);
});
