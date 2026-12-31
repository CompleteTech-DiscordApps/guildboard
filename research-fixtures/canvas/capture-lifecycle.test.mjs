import assert from 'node:assert/strict';
import test from 'node:test';
import {createCaptureLifecycle} from './capture-lifecycle.mjs';

function harness() {
  const calls = [];
  const lifecycle = createCaptureLifecycle({
    onComplete: (token) => calls.push({type: 'complete', instance: token.instance}),
    onCancel: (token, reason) => calls.push({type: 'cancel', instance: token.instance, reason}),
  });
  const begin = ({surface = {}, pointerId = 4, gestureId = 'gesture', acquireCapture = () => true,
    releaseCapture = () => {}, clearPreview = () => calls.push({type: 'clear', gestureId})} = {}) => {
    const token = lifecycle.beginGesture({surface, pointerId, gestureId, acquireCapture, releaseCapture, clearPreview});
    return {token, surface};
  };
  return {lifecycle, calls, begin};
}

test('pointer-up completes once and treats synchronous lost capture during release as ordinary', () => {
  const {lifecycle, calls, begin} = harness();
  const {token} = begin({releaseCapture: () => lifecycle.lostCapture(token)});

  assert.equal(lifecycle.pointerUp(token), true);
  assert.equal(lifecycle.lostCapture(token), false);
  assert.deepEqual(calls.map(({type}) => type), ['clear', 'complete']);
});

test('completion releases the old capture before its callback starts a new gesture', () => {
  const events = [];
  let lifecycle;
  let replacement;
  lifecycle = createCaptureLifecycle({
    onComplete: () => {
      events.push('complete');
      replacement = lifecycle.beginGesture({surface: 'surface', pointerId: 4, gestureId: 'next',
        acquireCapture: () => { events.push('acquire-next'); return true; }});
    },
  });
  const first = lifecycle.beginGesture({surface: 'surface', pointerId: 4, gestureId: 'first',
    acquireCapture: () => true,
    releaseCapture: () => events.push('release-first'),
  });

  assert.equal(lifecycle.pointerUp(first), true);
  assert.deepEqual(events, ['release-first', 'complete', 'acquire-next']);
  assert.equal(lifecycle.isActive(replacement), true);
});

test('preview cleanup releases the old capture before its callback starts a new gesture', () => {
  const events = [];
  let lifecycle;
  let replacement;
  lifecycle = createCaptureLifecycle({onCancel: () => events.push('cancel')});
  const first = lifecycle.beginGesture({surface: 'surface', pointerId: 4, gestureId: 'first',
    acquireCapture: () => true,
    releaseCapture: () => events.push('release-first'),
    clearPreview: () => {
      events.push('clear-first');
      replacement = lifecycle.beginGesture({surface: 'surface', pointerId: 4, gestureId: 'next',
        acquireCapture: () => { events.push('acquire-next'); return true; }});
    },
  });

  assert.equal(lifecycle.pointerCancel(first), true);
  assert.deepEqual(events, ['release-first', 'clear-first', 'acquire-next', 'cancel']);
  assert.equal(lifecycle.isActive(replacement), true);
});

test('unexpected lost capture cancels the matching gesture and ignores unrelated pointers', () => {
  const {lifecycle, calls, begin} = harness();
  const {token} = begin();
  const other = Object.freeze({...token, pointerId: token.pointerId + 1});

  assert.equal(lifecycle.lostCapture(other), false);
  assert.equal(lifecycle.lostCapture(token), true);
  assert.equal(lifecycle.lostCapture(token), false);
  assert.deepEqual(calls.map(({type, reason}) => [type, reason]), [
    ['clear', undefined], ['cancel', 'lost-capture'],
  ]);
});

test('pointer cancellation clears preview once and permits a later gesture', () => {
  const {lifecycle, calls, begin} = harness();
  const first = begin({pointerId: 8});
  assert.equal(lifecycle.pointerCancel(first.token), true);
  assert.equal(lifecycle.pointerCancel(first.token), false);
  const second = begin({pointerId: 8, gestureId: 'next'});
  assert.equal(lifecycle.pointerUp(second.token), true);

  assert.deepEqual(calls.filter(({type}) => type === 'cancel').map(({reason}) => reason), ['pointer-cancel']);
  assert.equal(calls.filter(({type}) => type === 'clear').length, 2);
  assert.equal(calls.filter(({type}) => type === 'complete').length, 1);
});

test('a reused numeric pointer ID does not let delayed loss cancel the previous instance', () => {
  const {lifecycle, calls, begin} = harness();
  const old = begin({pointerId: 3, gestureId: 'old'});
  lifecycle.pointerUp(old.token);
  const current = begin({pointerId: 3, gestureId: 'new'});

  assert.equal(lifecycle.lostCapture(old.token), false);
  assert.equal(lifecycle.isActive(current.token), true);
  assert.equal(lifecycle.pointerUp(current.token), true);
  assert.deepEqual(calls.filter(({type}) => type === 'complete').length, 2);
});

test('delayed loss from a previous surface cannot affect the current owner', () => {
  const {lifecycle, calls, begin} = harness();
  const old = begin({surface: {}, pointerId: 6, gestureId: 'old-surface'});
  lifecycle.pointerUp(old.token);
  const current = begin({surface: {}, pointerId: 6, gestureId: 'new-surface'});

  assert.equal(lifecycle.lostCapture(old.token), false);
  assert.equal(lifecycle.isActive(current.token), true);
  assert.equal(calls.some(({type, reason}) => type === 'cancel' && reason === 'lost-capture'), false);
});

test('failed capture acquisition cancels and clears pending preview', () => {
  const {lifecycle, calls, begin} = harness();
  const {token} = begin({acquireCapture: () => false});

  assert.equal(lifecycle.isActive(token), false);
  assert.equal(lifecycle.pointerUp(token), false);
  assert.deepEqual(calls.map(({type, reason}) => [type, reason]), [
    ['clear', undefined], ['cancel', 'capture-acquisition-failed'],
  ]);
});

test('surface disposal cancels only its owning gesture', () => {
  const {lifecycle, calls, begin} = harness();
  const surface = {};
  const {token} = begin({surface, pointerId: 2});
  assert.equal(lifecycle.disposeSurface({}), false);
  assert.equal(lifecycle.disposeSurface(surface), true);
  assert.equal(lifecycle.disposeSurface(surface), false);

  assert.deepEqual(calls.filter(({type}) => type === 'cancel').map(({reason}) => reason), ['surface-disposed']);
});

test('capture acquisition reentrancy cannot resurrect a gesture cancelled during acquisition', () => {
  const {lifecycle, calls} = harness();
  const token = lifecycle.beginGesture({
    surface: {}, pointerId: 11, gestureId: 'reentrant',
    acquireCapture: (acquiredToken) => { lifecycle.lostCapture(acquiredToken); return true; },
    releaseCapture: () => {},
    clearPreview: () => calls.push({type: 'clear'}),
  });

  assert.equal(lifecycle.isActive(token), false);
  assert.deepEqual(calls.map(({type, reason}) => [type, reason]), [
    ['clear', undefined], ['cancel', 'lost-capture'],
  ]);
});

test('rejects invalid or overlapping gestures without changing the active gesture', () => {
  const {lifecycle, begin} = harness();
  const {token} = begin();
  assert.throws(() => lifecycle.beginGesture({surface: {}, pointerId: -1, gestureId: 'bad'}), TypeError);
  assert.throws(() => lifecycle.beginGesture({surface: {}, pointerId: 5, gestureId: 'overlap'}), Error);
  assert.equal(lifecycle.isActive(token), true);
  assert.equal(lifecycle.pointerUp(token), true);
});
