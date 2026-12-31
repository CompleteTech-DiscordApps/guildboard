import assert from 'node:assert/strict';
import test from 'node:test';
import {createHydrationProbe} from './scene-hydration-interleaving.mjs';

// Every scene deliberately reuses the same rectangle ID, even across boards.
function scene(x) {
  return [{id: 'rect', type: 'rectangle', x, y: 5, width: 20, height: 10, isDeleted: false}];
}

test('delayed A callbacks cannot complete B, replace its scene or attempt an edit', () => {
  const probe = createHydrationProbe();
  const a = probe.start('A');
  const b = probe.start('B');
  a.ready(scene(10));
  a.change(scene(11), 'local');
  a.fail();
  b.change(scene(21), 'local');
  b.ready(scene(20));
  b.change(scene(20));
  a.ready(scene(12));
  a.change(scene(21), 'local');
  a.fail();

  assert.deepEqual(probe.trace.map(({candidate}) => candidate),
    [null, null, null, null, null, null, false, false, null, null, null]);
  const first = {board: 'A', load: 1};
  const second = {board: 'B', load: 2};
  assert.deepEqual(probe.trace.map(({event, source, current, phase, displayed, attempts}) =>
    [event, source, current, phase, displayed, attempts]), [
    ['start', first, first, 'loading', null, 0],
    ['start', second, second, 'loading', null, 0],
    ['ready', first, second, 'loading', null, 0],
    ['change', first, second, 'loading', null, 0],
    ['fail', first, second, 'loading', null, 0],
    ['change', second, second, 'loading', null, 0],
    ['ready', second, second, 'ready', scene(20), 0],
    ['change', second, second, 'ready', scene(20), 0],
    ['ready', first, second, 'ready', scene(20), 0],
    ['change', first, second, 'ready', scene(20), 0],
    ['fail', first, second, 'ready', scene(20), 0],
  ]);
  assert.deepEqual(probe.attempts, []);

  // The same geometry from stale A must not suppress B's first genuine change.
  b.change(scene(21), 'local');
  b.change(scene(21), 'local');
  assert.deepEqual(probe.trace.slice(-2).map(({candidate}) => candidate), [true, false]);
  assert.deepEqual(probe.trace.at(-1).displayed, scene(21));
  assert.deepEqual(probe.attempts, [{source: second, elements: scene(21)}]);
});

test('a fresh load observes its own starting scene before the first local change', () => {
  const probe = createHydrationProbe();
  for (const board of ['A', 'B']) {
    const load = probe.start(board);
    load.ready(scene(10));
    load.change([], 'local');
    assert.equal(probe.trace.at(-1).candidate, true);
    assert.deepEqual(probe.trace.at(-1).displayed, []);
  }
  assert.deepEqual(probe.attempts, [
    {source: {board: 'A', load: 1}, elements: []},
    {source: {board: 'B', load: 2}, elements: []},
  ]);
});

test('returning to A distinguishes both earlier loads even with identical element IDs', () => {
  const probe = createHydrationProbe();
  const oldA = probe.start('A');
  const b = probe.start('B');
  b.ready(scene(20));
  const newA = probe.start('A');
  oldA.ready(scene(10));
  oldA.fail();
  b.change(scene(22), 'local');
  for (const step of probe.trace.slice(3)) {
    assert.deepEqual(step.current, {board: 'A', load: 3});
    assert.equal(step.phase, 'loading');
    assert.equal(step.displayed, null);
  }
  newA.ready(scene(30));
  oldA.ready(scene(10));
  oldA.change(scene(31), 'local');
  oldA.fail();
  b.fail();
  for (const step of probe.trace.slice(-5)) {
    assert.equal(step.phase, 'ready');
    assert.deepEqual(step.displayed, scene(30));
    assert.equal(step.attempts, 0);
  }
  newA.change(scene(31), 'local');
  assert.deepEqual(probe.attempts, [{source: {board: 'A', load: 3}, elements: scene(31)}]);
});

test('only a tentative local candidate attempts an edit and duplicate completion cannot reset it', () => {
  const probe = createHydrationProbe();
  const a = probe.start('A');
  const initial = scene(10);
  a.ready(initial);
  initial[0].x = 99;
  a.change(scene(10), 'local');
  a.change(scene(12));
  assert.deepEqual(probe.trace.slice(-2).map(({candidate}) => candidate), [false, true]);
  assert.deepEqual(probe.trace.at(-1).displayed, scene(10));
  assert.deepEqual(probe.attempts, []);

  const edit = scene(15);
  a.change(edit, 'local');
  edit[0].x = 99;
  a.ready(scene(40));
  a.fail();
  a.change(scene(15), 'local');
  for (const step of probe.trace.slice(-4)) {
    assert.equal(step.phase, 'ready');
    assert.deepEqual(step.displayed, scene(15));
    assert.equal(step.attempts, 1);
  }
  assert.deepEqual(probe.attempts, [{source: {board: 'A', load: 1}, elements: scene(15)}]);
});

test('current failure is terminal for that load and a fresh load can recover', () => {
  const probe = createHydrationProbe();
  const a = probe.start('A');
  a.fail();
  a.fail();
  a.ready(scene(10));
  a.change(scene(11), 'local');
  for (const step of probe.trace.slice(1)) {
    assert.equal(step.phase, 'failed');
    assert.equal(step.displayed, null);
    assert.equal(step.attempts, 0);
  }
  const retry = probe.start('A');
  retry.ready(scene(10));
  a.fail();
  assert.equal(probe.trace.at(-1).phase, 'ready');
  assert.deepEqual(probe.trace.at(-1).displayed, scene(10));
});

for (const phase of ['loading', 'ready']) {
  test(`disposal while ${phase} makes retained callbacks inert`, () => {
    const probe = createHydrationProbe();
    const a = probe.start('A');
    if (phase === 'ready') a.ready(scene(10));
    const before = probe.trace.length;
    probe.dispose();
    a.ready(scene(20));
    a.change(scene(21), 'local');
    a.fail();
    probe.dispose();
    for (const step of probe.trace.slice(before)) {
      assert.equal(step.current, null);
      assert.equal(step.phase, 'disposed');
      assert.equal(step.displayed, null);
    }
    assert.deepEqual(probe.attempts, []);
    assert.throws(() => probe.start('B'), /disposed/);
  });
}
