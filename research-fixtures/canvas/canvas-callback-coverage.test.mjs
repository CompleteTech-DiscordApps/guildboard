import assert from 'node:assert/strict';
import test from 'node:test';
import {measureCallbackCoverage} from './canvas-callback-coverage.mjs';

function rectangle(x) {
  return {id: 'box', type: 'rectangle', x, y: 2, width: 3, height: 4,
    version: 1, isDeleted: false};
}

function callback(x, phase = 'draw') {
  return {phase, elements: [{...rectangle(x), text: 'outside the projection'}],
    state: {viewModeEnabled: false}, files: {a: {dataURL: 'outside the projection'}}};
}

// Supply the expected observation separately, without consulting the callback log.
function terminal(x) {
  return {elements: [rectangle(x)], viewMode: false, files: ['a']};
}

function* draw(count) {
  const sample = callback(0);
  for (let x = 1; x <= count; x++) {
    sample.elements[0].x = x;
    yield sample;
  }
}

for (const [offered, captured, omitted, matches] of [
  [199, 199, 0, true],
  [200, 200, 0, true],
  [201, 200, 1, false],
]) {
  test(`${offered} callbacks give the expected counts and last projection`, () => {
    const result = measureCallbackCoverage(draw(offered), terminal(offered));
    assert.deepEqual(result.totals, {offered, captured, omitted});
    assert.deepEqual(result.byPhase.draw, {offered, captured, omitted});
    assert.deepEqual(result.lastRetained, terminal(captured));
    assert.equal(result.truncated, omitted !== 0);
    assert.equal(result.matchesTerminal, matches);
  });
}

// Simulate local callback snapshots only, without submitting any operation.
function* deleteAndUndo(count) {
  yield* draw(count);
  const deletion = callback(count, 'delete');
  deletion.elements[0].isDeleted = true;
  yield deletion;
  yield callback(count, 'undo');
}

test('a hidden deletion and undo restore the projection but leave two gaps', () => {
  const result = measureCallbackCoverage(deleteAndUndo(200), terminal(200));
  assert.deepEqual(result.totals, {offered: 202, captured: 200, omitted: 2});
  assert.deepEqual(result.byPhase.draw, {offered: 200, captured: 200, omitted: 0});
  assert.deepEqual(result.byPhase.delete, {offered: 1, captured: 0, omitted: 1});
  assert.deepEqual(result.byPhase.undo, {offered: 1, captured: 0, omitted: 1});
  assert.equal(result.matchesTerminal, true);
  assert.equal(result.truncated, true);
});

test('the last retained tombstone differs from the independently observed live element', () => {
  const result = measureCallbackCoverage(deleteAndUndo(199), terminal(199));
  assert.deepEqual(result.byPhase.delete, {offered: 1, captured: 1, omitted: 0});
  assert.deepEqual(result.byPhase.undo, {offered: 1, captured: 0, omitted: 1});
  assert.equal(result.lastRetained.elements[0].isDeleted, true);
  assert.equal(result.matchesTerminal, false);
});

test('view mode and file keys each distinguish otherwise identical projections', () => {
  function* burst() {
    yield* draw(198);
    const sample = callback(198, 'view');
    sample.state.viewModeEnabled = true;
    yield sample;
    sample.phase = 'files';
    sample.files.b = {};
    yield sample;
    sample.phase = 'view';
    sample.state.viewModeEnabled = false;
    yield sample;
    sample.phase = 'files';
    delete sample.files.a;
    yield sample;
  }
  const retained = {...terminal(198), viewMode: true, files: ['a', 'b']};
  for (const observation of [
    {...terminal(198), files: ['b']},
    {...retained, viewMode: false},
    {...retained, files: ['b']},
    {...retained, files: ['b', 'a']},
  ]) {
    const result = measureCallbackCoverage(burst(), observation);
    assert.deepEqual(result.lastRetained, retained);
    assert.deepEqual(result.totals, {offered: 202, captured: 200, omitted: 2});
    assert.deepEqual(result.byPhase.view, {offered: 2, captured: 1, omitted: 1});
    assert.deepEqual(result.byPhase.files, {offered: 2, captured: 1, omitted: 1});
    assert.equal(result.matchesTerminal, false);
  }
});

test('a missing terminal observation cannot be reported as a mismatch', () => {
  assert.throws(() => measureCallbackCoverage(draw(1)), /terminal observation/i);
});

test('a terminal difference does not imply missing callbacks', () => {
  const observation = terminal(1);
  observation.elements[0].version++;
  const result = measureCallbackCoverage(draw(1), observation);
  assert.equal(result.matchesTerminal, false);
  assert.equal(result.truncated, false);
  assert.deepEqual(result.totals, {offered: 1, captured: 1, omitted: 0});
});

test('a saturated run leaves the next run fresh and independent', () => {
  const first = measureCallbackCoverage(draw(201), terminal(201));
  const second = measureCallbackCoverage(draw(1), terminal(1));
  assert.deepEqual(second.totals, {offered: 1, captured: 1, omitted: 0});
  assert.deepEqual(second.lastRetained, terminal(1));
  assert.equal(second.matchesTerminal, true);
  assert.deepEqual(first.byPhase.draw, {offered: 201, captured: 200, omitted: 1});
  assert.deepEqual(first.lastRetained, terminal(200));
});

test('an empty run has no retained observation to compare', () => {
  const result = measureCallbackCoverage([], terminal(0));
  assert.deepEqual(result.totals, {offered: 0, captured: 0, omitted: 0});
  assert.equal(result.lastRetained, null);
  assert.equal(result.matchesTerminal, null);
  assert.equal(result.truncated, false);
});

test('a long streamed tail is counted without inspecting omitted scenes', () => {
  const unreadable = new Proxy({}, {
    get() { assert.fail('read an omitted element or state'); },
    ownKeys() { assert.fail('read omitted files'); },
  });
  function* burst() {
    yield* draw(200);
    for (let i = 0; i < 100_000; i++) {
      yield {phase: 'draw', elements: unreadable, state: unreadable, files: unreadable};
    }
  }
  const result = measureCallbackCoverage(burst(), terminal(200));
  assert.deepEqual(result.byPhase.draw, {offered: 100_200, captured: 200, omitted: 100_000});
  assert.equal(result.matchesTerminal, true);
  assert.equal(result.truncated, true);
  assert.deepEqual(Object.keys(result).sort(),
    ['byPhase', 'lastRetained', 'matchesTerminal', 'totals', 'truncated']);
});

test('unknown phase names cannot grow the counters', () => {
  for (const phase of ['unlisted', '__proto__', 'constructor']) {
    assert.throws(() => measureCallbackCoverage([callback(1, phase)], terminal(1)),
      /unknown callback phase/i);
  }
});
