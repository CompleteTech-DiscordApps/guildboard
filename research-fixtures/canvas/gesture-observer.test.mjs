import assert from 'node:assert/strict';
import test from 'node:test';
import {createGestureObserver} from './gesture-observer.mjs';

const rect = (id, x = 0, isDeleted = false) => ({
  id, type: 'rectangle', x, y: 1, width: 20, height: 30, isDeleted,
});

test('repeated callbacks are retained as bounded observations with only the first change', () => {
  const observer = createGestureObserver([rect('a')]);
  observer.beginGesture('g1');
  assert.deepEqual(observer.observe([rect('a', 5)]), ['a']);
  assert.deepEqual(observer.observe([rect('a', 5)]), []);
  observer.endGesture();
  const callbacks = observer.read().entries.filter(entry => entry.type === 'callback');
  assert.deepEqual(callbacks.map(entry => entry.changedIds), [['a'], []]);
});

test('unrelated remote edits and deletions are recorded without same-id ambiguity', () => {
  const observer = createGestureObserver([rect('gesture'), rect('remote')]);
  observer.beginGesture('g2');
  const remotelyChanged = [rect('gesture'), rect('remote', 9, true)];
  observer.accept(remotelyChanged, {kind: 'remote'});
  assert.deepEqual(observer.observe(remotelyChanged), ['remote']);
  const ended = observer.endGesture();
  assert.deepEqual(ended.ambiguousIds, []);
  const update = observer.read().entries.find(entry => entry.type === 'accepted-update');
  assert.deepEqual(update.changedIds, ['remote']);
  assert.deepEqual(update.deletedIds, ['remote']);
});

test('a remote change to an ID observed during a gesture surfaces ambiguity', () => {
  const observer = createGestureObserver([rect('same')]);
  observer.beginGesture('g3');
  observer.observe([rect('same', 5)]);
  const remote = [rect('same', 12)];
  observer.accept(remote, {kind: 'remote'});
  observer.observe(remote);
  assert.deepEqual(observer.endGesture().ambiguousIds, ['same']);
});

test('rollback records the changed ID and cancellation closes the gesture', () => {
  const original = [rect('a')];
  const observer = createGestureObserver(original);
  observer.beginGesture('g4');
  const optimistic = [rect('a', 8)];
  observer.accept(optimistic);
  observer.observe(optimistic);
  observer.accept(original, {kind: 'rollback'});
  assert.deepEqual(observer.observe(original), ['a']);
  assert.deepEqual(observer.endGesture('cancelled'), {
    type: 'gesture-end', gestureId: 'g4', status: 'cancelled', ambiguousIds: [], attributionIncomplete: false,
  });
  assert.ok(observer.read().entries.some(entry => entry.type === 'accepted-update' && entry.kind === 'rollback'));
});

test('callbacks after view mode begins are marked late and not attributed to the gesture', () => {
  const observer = createGestureObserver([rect('a')]);
  observer.beginGesture('g5');
  observer.beginViewMode();
  observer.observe([rect('a', 4)]);
  const callback = observer.read().entries.find(entry => entry.type === 'callback');
  assert.equal(callback.gestureId, null);
  assert.equal(callback.lateAfterViewMode, true);
  assert.deepEqual(observer.endGesture().ambiguousIds, []);
});

test('later input mutation cannot rewrite earlier observations', () => {
  const input = [rect('a', 3)];
  const observer = createGestureObserver([rect('a')]);
  observer.observe(input);
  input[0].x = 99;
  input.push(rect('b'));
  const saved = observer.read().entries[0];
  assert.deepEqual(saved.changedIds, ['a']);
  assert.deepEqual(observer.read().entries[0], saved);
});

test('trace overflow is explicit and element bounds fail before recording', () => {
  const observer = createGestureObserver([], {maxEntries: 1});
  observer.beginGesture('g6');
  observer.observe([rect('a')]);
  assert.equal(observer.read().entries.length, 1);
  assert.equal(observer.read().overflow, true);
  assert.throws(() => createGestureObserver([rect('a'), rect('b')], {maxElements: 1}), RangeError);
});

test('a malformed late entry leaves accepted and observed batches unchanged', () => {
  const observer = createGestureObserver([rect('a')]);
  observer.beginGesture('dense');
  const malformed = rect('b');
  malformed.x = Number.NaN;
  assert.throws(() => observer.observe([rect('a', 4), malformed]), TypeError);
  assert.deepEqual(observer.observe([rect('a', 4)]), ['a']);

  const invalidAccepted = rect('c');
  invalidAccepted.width = Infinity;
  assert.throws(() => observer.accept([rect('a', 9), invalidAccepted]), TypeError);
  observer.accept([rect('a'), rect('d')]);
  const update = observer.read().entries.filter(entry => entry.type === 'accepted-update').at(-1);
  assert.deepEqual(update.changedIds, ['d']);
  assert.deepEqual(observer.endGesture().ambiguousIds, []);
});

test('duplicate IDs, sparse batches, malformed flags and non-finite geometry are rejected', () => {
  assert.throws(() => createGestureObserver([rect('same'), rect('same', 1)]), TypeError);
  const sparse = [];
  sparse.length = 1;
  assert.throws(() => createGestureObserver(sparse), TypeError);

  const observer = createGestureObserver([rect('a')]);
  for (const invalid of [
    {...rect('a'), x: NaN},
    {...rect('a'), y: Infinity},
    {...rect('a'), width: -Infinity},
    {...rect('a'), height: '3'},
    {...rect('a'), isDeleted: 0},
    {...rect('a'), isDeleted: undefined},
  ]) {
    assert.throws(() => observer.observe([invalid]), TypeError);
  }
  assert.deepEqual(observer.observe([{...rect('a'), x: 0, y: 0, width: 0, height: 0}]), ['a']);
});

test('gesture identity tracking stays bounded after trace overflow and resets after cancellation', () => {
  const observer = createGestureObserver([], {maxEntries: 1, maxGestureIds: 2});
  observer.beginGesture('churn');
  for (const id of ['a', 'b', 'c', 'd', 'e']) {
    observer.observe([rect(id)]);
    observer.accept([], {kind: 'remote'});
  }
  const ended = observer.endGesture('cancelled');
  assert.equal(ended.status, 'cancelled');
  assert.equal(ended.attributionIncomplete, true);
  assert.equal(observer.read().overflow, true);

  observer.beginGesture('next');
  observer.observe([rect('fresh')]);
  const next = observer.endGesture();
  assert.deepEqual(next.ambiguousIds, []);
  assert.equal(next.attributionIncomplete, false);
});

test('read results and gesture results are detached from retained state', () => {
  const observer = createGestureObserver([rect('a')]);
  observer.beginGesture('detached');
  observer.observe([rect('a', 2)]);
  const ended = observer.endGesture();
  ended.ambiguousIds.push('spoofed');
  ended.attributionIncomplete = true;
  const result = observer.read();
  result.entries[0].gestureId = 'changed';
  result.entries[1].changedIds.push('spoofed');
  result.entries.length = 0;
  result.overflow = true;
  assert.deepEqual(observer.read(), {
    entries: [
      {type: 'gesture-start', gestureId: 'detached'},
      {type: 'callback', changedIds: ['a'], deletedIds: [], candidateIds: ['a'], gestureId: 'detached', viewMode: false, lateAfterViewMode: false},
      {type: 'gesture-end', gestureId: 'detached', status: 'completed', ambiguousIds: [], attributionIncomplete: false},
    ],
    overflow: false,
  });
});
