import {test} from 'node:test';
import assert from 'node:assert/strict';
import {collectUndoCallbacks, focusEditor, pressUndo, validateEvidence} from './remote-undo-probe.mjs';

const element = (id, x, isDeleted = false) => ({id, type: 'rectangle', x, y: 1, width: 20, height: 20, version: 1, versionNonce: 10, isDeleted});
function evidence() {
  const base = [element('remote', 1), element('dead', 2, true)];
  const local = [...base, element('local', 3)];
  return {trials: ['control', 'separate', 'same'].map(name => {
    const remote = structuredClone(local);
    if (name === 'separate') { remote[0].x = 71; remote[0].version++; remote[0].versionNonce++; }
    if (name === 'same') { remote[2].x = 73; remote[2].version++; remote[2].versionNonce++; }
    const after = structuredClone(remote); after[2].isDeleted = true;
    const callbacks = [{phase: 'local', elements: structuredClone(local)}];
    if (name !== 'control') callbacks.push({phase: 'remote', elements: structuredClone(remote)});
    callbacks.push({phase: 'undo', elements: structuredClone(after)});
    return {name, localId: 'local', snapshots: {beforeLocal: structuredClone(base), beforeRemote: structuredClone(local), beforeUndo: remote, afterUndo: after}, callbacks, overflow: false};
  }), blockedRequests: [], pageErrors: []};
}
test('complete observations and divergent remote outcomes are retained', () => {
  const data = evidence(); data.trials[1].snapshots.afterUndo[0].x = 1;
  data.trials[1].callbacks.at(-1).elements = structuredClone(data.trials[1].snapshots.afterUndo);
  assert.doesNotThrow(() => validateEvidence(data));
});
test('hydration changes nonce only on its target in both trials', () => {
  for (const [trial, target, other] of [[1, 0, 2], [2, 2, 0]]) {
    for (const mutate of [
      t => { t.snapshots.beforeUndo[target].versionNonce = t.snapshots.beforeRemote[target].versionNonce; },
      t => { t.snapshots.beforeUndo[other].versionNonce++; },
    ]) {
      const data = evidence(); mutate(data.trials[trial]);
      data.trials[trial].callbacks[1].elements = structuredClone(data.trials[trial].snapshots.beforeUndo);
      assert.throws(() => validateEvidence(data));
    }
  }
});
test('hydration and successful control undo require matching callbacks', () => {
  for (const trial of [0, 1, 2]) {
    const data = evidence(); data.trials[trial].callbacks.splice(trial === 0 ? -1 : 1, 1);
    assert.throws(() => validateEvidence(data));
  }
});
test('changed remote undo requires a matching ordered scene from the undo phase', () => {
  for (const trial of [1, 2]) {
    for (const mutate of [
      t => t.callbacks.pop(),
      t => { t.callbacks.at(-1).elements = structuredClone(t.snapshots.beforeUndo); },
      t => t.callbacks.at(-1).elements.reverse(),
      t => { t.callbacks.at(-1).phase = 'remote'; },
    ]) {
      const data = evidence(); mutate(data.trials[trial]);
      assert.throws(() => validateEvidence(data), /undo callback must capture the scene/);
    }
  }
});
test('unchanged remote undo is valid without an undo callback', () => {
  const data = evidence();
  for (const trial of data.trials.slice(1)) {
    trial.snapshots.afterUndo = structuredClone(trial.snapshots.beforeUndo);
    trial.callbacks.pop();
  }
  assert.doesNotThrow(() => validateEvidence(data));
});
test('collection waits for a delayed matching undo callback', async () => {
  const data = evidence();
  const trial = data.trials[1];
  const {beforeUndo, afterUndo} = trial.snapshots;
  const match = trial.callbacks.pop();
  const stale = {phase: 'undo', elements: beforeUndo};
  const reads = [
    [...trial.callbacks],
    [...trial.callbacks, stale],
    [...trial.callbacks, stale, match],
  ];
  let polls = 0;
  const page = {evaluate: async () => ({callbacks: reads[polls++], overflow: false})};
  Object.assign(trial, await collectUndoCallbacks(page, beforeUndo, afterUndo));
  assert.equal(polls, reads.length);
  assert.deepEqual(trial.callbacks, reads.at(-1));
  assert.doesNotThrow(() => validateEvidence(data));
});
test('collection retains incomplete observations for validation when the wait expires', async () => {
  const data = evidence();
  const trial = data.trials[2];
  const {beforeUndo, afterUndo} = trial.snapshots;
  trial.callbacks.at(-1).elements = beforeUndo;
  const page = {evaluate: async () => ({callbacks: trial.callbacks, overflow: false})};
  Object.assign(trial, await collectUndoCallbacks(page, beforeUndo, afterUndo, 0));
  assert.throws(() => validateEvidence(data), /same undo callback must capture the scene/);
});
test('collection reads the callback log once when undo leaves the scene unchanged', async () => {
  const trial = evidence().trials[2];
  const {beforeUndo} = trial.snapshots;
  trial.callbacks.pop();
  let polls = 0;
  const observations = {callbacks: trial.callbacks, overflow: false};
  const page = {evaluate: async () => { polls++; return observations; }};
  assert.deepEqual(await collectUndoCallbacks(page, beforeUndo, structuredClone(beforeUndo)), observations);
  assert.equal(polls, 1);
});
test('missing trials, checkpoints, tombstones, callbacks or overflow are rejected', () => {
  for (const mutate of [
    e => e.trials.pop(), e => delete e.trials[0].snapshots.beforeUndo,
    e => e.trials[0].snapshots.afterUndo.splice(1, 1),
    e => delete e.trials[0].callbacks, e => e.trials[0].overflow = true,
    e => delete e.trials[0].callbacks[0].elements[0].version,
    e => e.trials[1].snapshots.beforeUndo[0].x = 1,
    e => e.blockedRequests.push('blocked'),
  ]) { const data = evidence(); mutate(data); assert.throws(() => validateEvidence(data)); }
});
test('local-only control must actually undo the local edit', () => {
  const data = evidence(); data.trials[0].snapshots.afterUndo[2].isDeleted = false;
  assert.throws(() => validateEvidence(data));
});
test('editor focus is set and verified before input', async () => {
  let focused = false;
  const page = {locator(selector) {
    assert.equal(selector, '.excalidraw-container');
    return {async focus() { focused = true; }, async evaluate() { return focused; }};
  }};
  await focusEditor(page);
  await assert.rejects(() => focusEditor({locator: () => ({focus: async () => {}, evaluate: async () => false})}));
});
test('undo uses the platform modifier and records the resolved shortcut', async () => {
  const keys = [];
  const page = {keyboard: {press: async key => keys.push(key)}};
  assert.equal(await pressUndo(page, 'darwin'), 'Meta+z');
  assert.equal(await pressUndo(page, 'linux'), 'Control+z');
  assert.deepEqual(keys, ['ControlOrMeta+z', 'ControlOrMeta+z']);
});
test('setup, callback, hydration and positive control must preserve the scene', () => {
  for (const mutate of [
    e => e.trials[0].snapshots.beforeRemote[0].x++,
    e => e.trials[0].snapshots.beforeRemote[2].type = 'ellipse',
    e => { e.trials[0].callbacks[0].elements = structuredClone(e.trials[0].snapshots.beforeLocal); },
    e => e.trials[1].snapshots.beforeUndo[0].isDeleted = true,
    e => e.trials[1].snapshots.beforeUndo[0].version--,
    e => e.trials[2].snapshots.beforeUndo[1].x++,
    e => e.trials[0].snapshots.afterUndo.shift(),
    e => e.trials[0].snapshots.afterUndo.reverse(),
  ]) { const data = evidence(); mutate(data); assert.throws(() => validateEvidence(data)); }
});
test('remote undo may resurrect or remove the tombstone', () => {
  for (const mutate of [scene => { scene[1].isDeleted = false; }, scene => scene.splice(1, 1)]) {
    const data = evidence(); mutate(data.trials[2].snapshots.afterUndo);
    data.trials[2].callbacks.at(-1).elements = structuredClone(data.trials[2].snapshots.afterUndo);
    assert.doesNotThrow(() => validateEvidence(data));
  }
});
