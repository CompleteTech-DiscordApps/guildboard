import assert from 'node:assert/strict';
import test from 'node:test';
import { projectFeedback } from './feedback.mjs';

const facts = (overrides = {}) => ({
  readable: true,
  mode: 'moderated',
  presentation: { active: false, presenterId: null, presenterName: null, connected: true },
  following: false,
  reducedMotion: false,
  connected: true,
  ...overrides,
});

const presenting = (name = 'Ari', presenterId = 'presenter-1', overrides = {}) => facts({
  presentation: { active: true, presenterId, presenterName: name, connected: true },
  ...overrides,
});

test('projects named controls and current mode and follow state', () => {
  const result = projectFeedback(presenting('Ari', 'presenter-1', { following: true, reducedMotion: true }));
  assert.deepEqual(result.controls, [
    { name: 'Board mode', state: 'Moderated' },
    { name: 'Presentation', state: 'Ari is presenting' },
    { name: 'Follow presenter', state: 'Following Ari', action: 'Unfollow presenter' },
    { name: 'Motion', state: 'Reduced motion' },
    { name: 'Connection', state: 'Connected' },
  ]);
  assert.equal(result.reducedMotion, true);
});

test('joining during a presentation announces its current presenter', () => {
  const result = projectFeedback(presenting());
  assert.equal(result.announcement, 'Presentation is active. Ari is presenting.');
});

test('replacement presenter and presentation stop announce meaningful changes', () => {
  const before = presenting();
  const replaced = projectFeedback(presenting('Bea', 'presenter-2'), before);
  assert.equal(replaced.announcement, 'Presenter changed. Bea is presenting.');
  const stopped = projectFeedback(facts(), presenting('Bea', 'presenter-2'));
  assert.equal(stopped.announcement, 'Presentation ended.');
});

test('stopping follow restores the local follow control and announces once', () => {
  const before = presenting('Ari', 'presenter-1', { following: true });
  const result = projectFeedback(presenting(), before);
  assert.deepEqual(result.controls[2], {
    name: 'Follow presenter', state: 'Not following', action: 'Follow presenter',
  });
  assert.equal(result.announcement, 'You are no longer following the presenter.');
});

test('presenter disconnect and return announce availability without losing presentation state', () => {
  const before = presenting();
  const offline = projectFeedback(presenting('Ari', 'presenter-1', {
    presentation: { active: true, presenterId: 'presenter-1', presenterName: 'Ari', connected: false },
  }), before);
  assert.equal(offline.controls[1].state, 'Presenter reconnecting');
  assert.equal(offline.announcement, 'Presenter disconnected. Reconnecting.');
  const returned = projectFeedback(presenting(), {
    ...before,
    presentation: { ...before.presentation, connected: false },
  });
  assert.equal(returned.announcement, 'Presenter reconnected.');
});

test('mode changes announce while unchanged duplicate facts are silent', () => {
  const before = facts();
  assert.equal(projectFeedback(facts({ mode: 'locked' }), before).announcement,
    'Board mode changed to locked.');
  assert.equal(projectFeedback(before, before).announcement, null);
});

test('connection loss and return announce their transitions', () => {
  const before = facts();
  const offline = projectFeedback(facts({ connected: false }), before);
  assert.equal(offline.announcement, 'Connection lost.');
  assert.equal(projectFeedback(facts(), facts({ connected: false })).announcement, 'Connection restored.');
});

test('duplicate notifications and viewport or cursor traffic stay silent', () => {
  const current = presenting();
  assert.equal(projectFeedback(current, current).announcement, null);
  const noisy = { ...current, viewport: { x: 99, y: 20, zoom: 2 }, cursor: { x: 1, y: 2 } };
  assert.equal(projectFeedback(noisy, current).announcement, null);
});

test('read loss immediately removes presenter details and uses a generic announcement', () => {
  const before = presenting('Ari', 'presenter-1');
  const result = projectFeedback(facts({ readable: false }), before);
  assert.deepEqual(result.controls[1], { name: 'Presentation', state: 'Unavailable' });
  assert.deepEqual(result.controls[2], {
    name: 'Follow presenter', state: 'Unavailable', action: 'Unavailable',
  });
  assert.equal(JSON.stringify(result).includes('Ari'), false);
  assert.equal(JSON.stringify(result).includes('presenter-1'), false);
  assert.equal(result.announcement, 'Presentation details are unavailable.');
});

test('reduced motion changes behavior flag without changing final semantic state', () => {
  const regular = projectFeedback(presenting('Ari', 'presenter-1', { reducedMotion: false }));
  const reduced = projectFeedback(presenting('Ari', 'presenter-1', { reducedMotion: true }));
  assert.equal(regular.reducedMotion, false);
  assert.equal(reduced.reducedMotion, true);
  assert.deepEqual(regular.controls.filter(({ name }) => name !== 'Motion'),
    reduced.controls.filter(({ name }) => name !== 'Motion'));
  assert.equal(reduced.announcement, regular.announcement);
});
