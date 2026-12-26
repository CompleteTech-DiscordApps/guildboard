import {test} from 'node:test';
import assert from 'node:assert/strict';
import {validateEvidence} from './remote-undo-probe.mjs';

const element = (id, x, isDeleted = false) => ({id, type: 'rectangle', x, y: 1, width: 20, height: 20, version: 1, isDeleted});
function evidence() {
  const base = [element('remote', 1), element('dead', 2, true)];
  const local = [...base, element('local', 3)];
  return {trials: ['control', 'separate', 'same'].map(name => {
    const remote = structuredClone(local);
    if (name === 'separate') remote[0].x = 71;
    if (name === 'same') remote[2].x = 73;
    const after = structuredClone(remote); after[2].isDeleted = true;
    return {name, localId: 'local', snapshots: {beforeLocal: base, beforeRemote: local, beforeUndo: remote, afterUndo: after}, callbacks: [{phase: 'local', elements: local}], overflow: false};
  }), blockedRequests: [], pageErrors: []};
}
test('complete observations and divergent remote outcomes are retained', () => {
  const data = evidence(); data.trials[1].snapshots.afterUndo[0].x = 1;
  assert.doesNotThrow(() => validateEvidence(data));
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
