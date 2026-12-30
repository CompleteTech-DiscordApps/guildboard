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
    type: 'gesture-end', gestureId: 'g4', status: 'cancelled', ambiguousIds: [],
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
