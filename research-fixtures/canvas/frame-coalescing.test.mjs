import assert from 'node:assert/strict';
import test from 'node:test';
import {FrameCoalescer} from './frame-coalescing.mjs';

class FrameScheduler {
  #next = 0;
  callbacks = new Map();
  cancelled = new Set();
  requestFrame = callback => {
    const id = ++this.#next;
    this.callbacks.set(id, callback);
    return id;
  };
  cancelFrame = id => {
    this.cancelled.add(id);
    this.callbacks.delete(id);
  };
  runNext() {
    const [id, callback] = this.callbacks.entries().next().value ?? [];
    assert.notEqual(id, undefined, 'a frame should be scheduled');
    this.callbacks.delete(id);
    callback(16);
  }
  selectNext() {
    const [id, callback] = this.callbacks.entries().next().value ?? [];
    assert.notEqual(id, undefined, 'a frame should be scheduled');
    this.callbacks.delete(id);
    return callback;
  }
}

const viewport = {x: 0, y: 0, width: 800, height: 600};
const regionA = {x: 1, y: 2, width: 10, height: 11};
const regionB = {x: 40, y: 20, width: 8, height: 9};
const scene = (revision, elements = []) => Object.freeze({revision, elements: Object.freeze(elements)});

function makeCoalescer({maxDirtyRegions = 8, onPaint} = {}) {
  const scheduler = new FrameScheduler();
  const paints = [];
  const coalescer = new FrameCoalescer({requestFrame: scheduler.requestFrame,
    cancelFrame: scheduler.cancelFrame, maxDirtyRegions,
    paint: projection => { paints.push(projection); return onPaint?.(projection); }});
  return {scheduler, paints, coalescer};
}

test('rapid invalidations schedule one frame and paint the latest complete scene', () => {
  const {scheduler, paints, coalescer} = makeCoalescer();
  const latest = {revision: 3, elements: [{id: 'a', x: 3}, {id: 'b', x: 8}]};
  coalescer.invalidate({boardId: 'board-a', scene: scene(0), dirtyRegions: [regionA], viewport});
  scheduler.runNext();
  assert.equal(paints[0].fullRedraw, true);
  coalescer.invalidate({boardId: 'board-a', scene: scene(1), dirtyRegions: [regionA], viewport});
  coalescer.invalidate({boardId: 'board-a', scene: scene(2), dirtyRegions: [regionB], viewport});
  coalescer.invalidate({boardId: 'board-a', scene: latest, dirtyRegions: [regionA], viewport});
  latest.elements[0].x = 99;
  assert.equal(scheduler.callbacks.size, 1);
  scheduler.runNext();
  assert.equal(paints.length, 2);
  assert.deepEqual(paints[1].scene, {revision: 3, elements: [{id: 'a', x: 3}, {id: 'b', x: 8}]});
  assert.equal(paints[1].boardId, 'board-a');
  assert.equal(paints[1].fullRedraw, false);
  assert.deepEqual(paints[1].dirtyRegions.slice().sort((a, b) => a.x - b.x), [regionA, regionB]);
  assert.ok(Object.isFrozen(paints[1].scene));
  assert.equal(paints[1].scene.elements[0].x, 3);
  assert.ok(Object.isFrozen(paints[1].scene.elements[0]));
});

test('touching dirty rectangles merge and exceeding the region budget redraws all', () => {
  const {scheduler, paints, coalescer} = makeCoalescer({maxDirtyRegions: 1});
  coalescer.invalidate({boardId: 'board-a', scene: scene(0), dirtyRegions: [regionA], viewport});
  scheduler.runNext();
  coalescer.invalidate({boardId: 'board-a', scene: scene(1), dirtyRegions: [regionA], viewport});
  coalescer.invalidate({boardId: 'board-a', scene: scene(2),
    dirtyRegions: [{x: 11, y: 2, width: 4, height: 3}], viewport});
  scheduler.runNext();
  assert.equal(paints[0].fullRedraw, true);
  assert.equal(paints[1].fullRedraw, false);
  assert.deepEqual(paints[1].dirtyRegions, [{x: 1, y: 2, width: 14, height: 11}]);

  coalescer.invalidate({boardId: 'board-a', scene: scene(3), dirtyRegions: [regionA], viewport});
  coalescer.invalidate({boardId: 'board-a', scene: scene(4), dirtyRegions: [regionB], viewport});
  scheduler.runNext();
  assert.equal(paints[2].fullRedraw, true);
  assert.equal(paints[2].dirtyRegions, null);
  assert.equal(paints[2].scene.revision, 4);
});

test('viewport-coordinate changes request a full redraw within budget', () => {
  const {scheduler, paints, coalescer} = makeCoalescer();
  coalescer.invalidate({boardId: 'board-a', scene: scene(0), dirtyRegions: [regionA], viewport});
  scheduler.runNext();
  coalescer.invalidate({boardId: 'board-a', scene: scene(1), dirtyRegions: [regionA], viewport});
  coalescer.invalidate({boardId: 'board-a', scene: scene(2), dirtyRegions: [regionB],
    viewport: {...viewport, x: 1}});
  scheduler.runNext();
  assert.equal(paints[1].fullRedraw, true);
  assert.equal(paints[1].dirtyRegions, null);
  assert.deepEqual(paints[1].viewport, {...viewport, x: 1});
});

test('invalidation during paint schedules a later frame with the newer scene', () => {
  const scheduler = new FrameScheduler();
  const paints = [];
  const second = scene(2, [{id: 'shape', x: 2}]);
  let coalescer;
  coalescer = new FrameCoalescer({requestFrame: scheduler.requestFrame,
    cancelFrame: scheduler.cancelFrame, maxDirtyRegions: 8, paint: projection => {
      paints.push(projection);
      if (projection.scene.revision === 1) {
        coalescer.invalidate({boardId: 'board-a', scene: second, dirtyRegions: [regionB], viewport});
      }
    }});
  coalescer.invalidate({boardId: 'board-a', scene: scene(1), dirtyRegions: [regionA], viewport});
  scheduler.runNext();
  assert.equal(paints.length, 1);
  assert.equal(scheduler.callbacks.size, 1);
  scheduler.runNext();
  assert.deepEqual(paints[1].scene, second);
  assert.equal(paints[1].fullRedraw, true);
  assert.equal(paints[1].dirtyRegions, null);
});

test('a paint failure does not wedge later presentation work', () => {
  let fail = true;
  const {scheduler, paints, coalescer} = makeCoalescer({onPaint: () => {
    if (fail) throw new Error('synthetic paint failure');
  }});
  coalescer.invalidate({boardId: 'board-a', scene: scene(1), dirtyRegions: [regionA], viewport});
  assert.throws(() => scheduler.runNext(), /synthetic paint failure/);
  fail = false;
  const resumed = scene(2);
  coalescer.invalidate({boardId: 'board-a', scene: resumed, dirtyRegions: [regionB], viewport});
  scheduler.runNext();
  assert.deepEqual(paints.at(-1).scene, resumed);
  assert.equal(paints.length, 2);
  assert.equal(paints.at(-1).fullRedraw, true);
});

test('board switch fences an already selected stale callback', () => {
  const {scheduler, paints, coalescer} = makeCoalescer();
  coalescer.invalidate({boardId: 'board-a', scene: scene(1), dirtyRegions: [regionA], viewport});
  const selectedOldFrame = scheduler.selectNext();
  coalescer.invalidate({boardId: 'board-b', scene: scene(1), dirtyRegions: [regionB], viewport});
  assert.equal(scheduler.cancelled.size, 1);
  selectedOldFrame(16);
  assert.equal(paints.length, 0);
  scheduler.runNext();
  assert.deepEqual(paints.map(({boardId}) => boardId), ['board-b']);
  assert.equal(paints[0].fullRedraw, true);
});

test('dispose cancels pending work and makes selected and future callbacks inert', () => {
  const {scheduler, paints, coalescer} = makeCoalescer();
  coalescer.invalidate({boardId: 'board-a', scene: scene(1), dirtyRegions: [regionA], viewport});
  const selected = scheduler.selectNext();
  coalescer.dispose();
  selected(16);
  coalescer.invalidate({boardId: 'board-a', scene: scene(2), dirtyRegions: [regionB], viewport});
  assert.equal(scheduler.callbacks.size, 0);
  assert.equal(paints.length, 0);
});

test('final coalesced projection equals the eager reference projection', () => {
  const {scheduler, paints, coalescer} = makeCoalescer();
  let eager;
  for (let revision = 1; revision <= 4; revision++) {
    eager = scene(revision, [{id: 'shape', x: revision}]);
    coalescer.invalidate({boardId: 'board-a', scene: eager,
      dirtyRegions: [revision % 2 ? regionA : regionB], viewport});
  }
  scheduler.runNext();
  assert.equal(paints.at(-1).boardId, 'board-a');
  assert.deepEqual(paints.at(-1).scene, eager);
});

test('reentrant returns to the previous board or viewport require a full redraw', () => {
  for (const transition of ['board', 'viewport']) {
    let coalescer;
    const original = {boardId: 'board-a', viewport};
    const changed = transition === 'board' ? {...original, boardId: 'board-b'} :
      {...original, viewport: {...viewport, x: 50}};
    const fixture = makeCoalescer({onPaint: projection => {
      if (projection.scene.revision === 2) {
        coalescer.invalidate({...original, scene: scene(3), dirtyRegions: [regionB]});
      }
    }});
    coalescer = fixture.coalescer;
    coalescer.invalidate({...original, scene: scene(1), dirtyRegions: [regionA]});
    fixture.scheduler.runNext();
    coalescer.invalidate({...changed, scene: scene(2), dirtyRegions: [regionA]});
    fixture.scheduler.runNext();
    fixture.scheduler.runNext();
    assert.equal(fixture.paints[2].fullRedraw, true, transition);
    assert.equal(fixture.paints[2].dirtyRegions, null, transition);
  }
});

test('rejected board switches leave accepted work scheduled', () => {
  for (const invalid of [
    {scene: scene(2), dirtyRegions: [{...regionA, width: -1}]},
    {scene: {bad: () => {}}, dirtyRegions: [regionB]},
  ]) {
    const {scheduler, paints, coalescer} = makeCoalescer();
    coalescer.invalidate({boardId: 'board-a', scene: scene(1), dirtyRegions: [regionA], viewport});
    assert.throws(() => coalescer.invalidate({boardId: 'board-b', viewport, ...invalid}));
    assert.equal(scheduler.callbacks.size, 1);
    assert.equal(scheduler.cancelled.size, 0);
    scheduler.runNext();
    assert.equal(paints[0].boardId, 'board-a');
    assert.equal(paints[0].scene.revision, 1);
  }
});
