// All scene observations and input flags in these tests are synthetic.
import assert from 'node:assert/strict';
import test from 'node:test';
import {setImmediate} from 'node:timers/promises';
import {collectContextMenuDiagnostics} from './context-menu-collection.mjs';

const pairs = [
  ['delete', false], ['delete', true],
  ['duplicate', false], ['duplicate', true],
  ['dismiss-wheel', false], ['dismiss-wheel', true],
];
const collectionFailure = 'all context menu trials must be collected and validated';

function fakeTrial({scenario, readonly}, {applyMenuAction = true, escapeTimesOut = false} = {}) {
  const rectangle = {id: 'menu-rectangle', type: 'rectangle', isDeleted: false, version: 1, x: 400, y: 280};
  const state = {
    elements: [
      rectangle,
      {id: 'menu-text', type: 'text', isDeleted: false, version: 1, text: 'Synthetic scene'},
      {id: 'menu-tombstone', type: 'rectangle', isDeleted: true, version: 1, x: 200},
    ],
    selectedIds: [], menu: null, viewMode: readonly, activeTool: 'selection',
    viewport: {scrollX: 0, scrollY: 0, zoom: 1},
    focus: {tag: 'DIV', role: null, label: null, menuAction: null, inCanvas: true},
  };
  const inputs = [];
  const recordInput = input => inputs.push({...input, trusted: true});
  const checkpoint = () => structuredClone(state);
  const before = checkpoint();

  const canEdit = !readonly && scenario !== 'dismiss-wheel';
  const action = scenario === 'delete' ? 'deleteSelectedElements' : 'duplicateSelection';
  recordInput({type: 'contextmenu'});
  state.menu = [{action: 'toggleStats', label: 'Stats', disabled: false, visible: true}];
  if (canEdit) {
    state.selectedIds = [rectangle.id];
    state.menu.push({action, label: scenario, disabled: false, visible: true});
  }
  const opened = checkpoint();

  let escaped = null;
  if (canEdit) {
    recordInput({type: 'click', action});
    state.menu = null;
    state.selectedIds = [];
    if (applyMenuAction && scenario === 'delete') {
      state.elements[0] = {...rectangle, isDeleted: true, version: 2};
    }
    if (applyMenuAction && scenario === 'duplicate') {
      const copy = {...rectangle, id: 'synthetic-copy', x: rectangle.x + 12, y: rectangle.y + 12};
      state.elements.push(copy);
      state.selectedIds = [copy.id];
    }
  } else {
    recordInput({type: 'keydown', key: 'Escape'});
    if (!escapeTimesOut) state.menu = null;
    escaped = checkpoint();
  }
  const finished = checkpoint();
  const callbacks = [structuredClone(opened), structuredClone(finished)];
  if (scenario === 'dismiss-wheel') {
    recordInput({type: 'wheel'});
    state.viewport.scrollY -= 120;
    callbacks.push(checkpoint());
  }
  const settled = checkpoint();

  let cleanup;
  if (escaped && escapeTimesOut) {
    recordInput({type: 'click', target: 'outside-menu'});
    state.menu = null;
    cleanup = {method: 'outside-click', after: checkpoint()};
  }

  return {
    scenario, readonly, before, opened, escaped, finished, settled, cleanup, callbacks, inputs,
    escapeDismissed: escaped ? escaped.menu === null : null,
    escapeDismissalTimedOut: escaped ? escapeTimesOut : null,
    overflow: false, inputOverflow: false,
  };
}

function assertAttemptOrder(report, statuses = []) {
  assert.equal(report.synthetic, true);
  assert.deepEqual(
    report.attempts.map(({scenario, readonly, status}) => [scenario, readonly, status]),
    pairs.map(([scenario, readonly], index) => [scenario, readonly, statuses[index] ?? 'observed']),
  );
}

async function collectRejectedReport(collectTrial, message) {
  const calls = [];
  const emissions = [];
  const finishEmission = Promise.withResolvers();
  let settled = false;
  const run = collectContextMenuDiagnostics({
    collectTrial: input => {
      calls.push([input.scenario, input.readonly]);
      return collectTrial(input);
    },
    emit: async report => {
      emissions.push(structuredClone(report));
      await finishEmission.promise;
    },
  });
  const recordSettlement = () => { settled = true; };
  run.then(recordSettlement, recordSettlement);

  try {
    await setImmediate();
    assert.deepEqual(calls, pairs);
    assert.equal(emissions.length, 1);
    assert.equal(settled, false, 'the collector must await emission before rejecting');
  } finally {
    finishEmission.resolve();
  }
  await assert.rejects(run, {name: 'AssertionError', message});
  assert.equal(emissions.length, 1);
  return emissions[0];
}

test('collects all six synthetic pairs serially and emits detached evidence', async () => {
  const events = [];
  const trials = [];
  const emissions = [];
  const report = await collectContextMenuDiagnostics({
    collectTrial: async input => {
      const {scenario, readonly} = input;
      events.push(['started', scenario, readonly]);
      await Promise.resolve();
      const trial = fakeTrial(input);
      trials.push(trial);
      events.push(['finished', scenario, readonly]);
      return trial;
    },
    emit: async evidence => {
      await setImmediate();
      emissions.push(structuredClone(evidence));
      events.push(['emitted']);
      evidence.attempts[0].trial.before.elements[0].id = 'edited-by-synthetic-emitter';
      evidence.attempts.pop();
    },
  });

  assert.deepEqual(events, [
    ...pairs.flatMap(pair => [['started', ...pair], ['finished', ...pair]]),
    ['emitted'],
  ]);
  assert.deepEqual(emissions, [{
    synthetic: true,
    attempts: trials.map(trial => ({
      scenario: trial.scenario, readonly: trial.readonly, trial, status: 'observed',
      blockedRequests: 0, pageErrors: 0, failedControls: [],
    })),
  }]);
  assert.deepEqual(report, emissions[0]);
});

test('retains the first thrown attempt and its signals through the remaining five trials', async () => {
  const report = await collectRejectedReport(input => {
    if (input.scenario === 'delete' && !input.readonly) {
      input.onBlockedRequest();
      input.onBlockedRequest();
      input.onPageError();
      throw new Error('Synthetic input collection interrupted');
    }
    return fakeTrial(input);
  }, collectionFailure);

  assertAttemptOrder(report, ['collection-failed']);
  assert.deepEqual(report.attempts[0], {
    scenario: 'delete', readonly: false, trial: null, status: 'collection-failed',
    blockedRequests: 2, pageErrors: 1, failedControls: [],
  });
  for (const attempt of report.attempts.slice(1)) {
    assert.equal(attempt.blockedRequests, 0);
    assert.equal(attempt.pageErrors, 0);
  }
});

test('retains a failed writable positive control as an invalid observation', async () => {
  const invalid = fakeTrial({scenario: 'delete', readonly: false}, {applyMenuAction: false});
  const report = await collectRejectedReport(
    input => input.scenario === 'delete' && !input.readonly ? invalid : fakeTrial(input),
    collectionFailure,
  );

  assertAttemptOrder(report, ['invalid-observation']);
  assert.deepEqual(report.attempts[0].trial, invalid);
});

test('retains a valid synthetic observation returned for the wrong scheduled pair', async () => {
  const wrongPair = fakeTrial({scenario: 'duplicate', readonly: false});
  const report = await collectRejectedReport(
    input => input.scenario === 'delete' && !input.readonly ? wrongPair : fakeTrial(input),
    collectionFailure,
  );

  assertAttemptOrder(report, ['invalid-observation']);
  assert.deepEqual(report.attempts[0].trial, wrongPair);
});

for (const [signal, callback, expectedCounts] of [
  ['blocked request', 'onBlockedRequest', [1, 0]],
  ['page error', 'onPageError', [0, 1]],
]) {
  test(`rejects a synthetic ${signal} after emitting all valid observations`, async () => {
    const report = await collectRejectedReport(input => {
      if (input.scenario === 'duplicate' && input.readonly) input[callback]();
      return fakeTrial(input);
    }, 'context menu trials must have zero blocked requests and page errors');

    assertAttemptOrder(report);
    assert.deepEqual(
      report.attempts.map(({blockedRequests, pageErrors}) => [blockedRequests, pageErrors]),
      [[0, 0], [0, 0], [0, 0], expectedCounts, [0, 0], [0, 0]],
    );
  });
}

test('emits all nine synthetic viewer Escape conditions and separate cleanup before rejection', async () => {
  const report = await collectRejectedReport(
    input => fakeTrial(input, {escapeTimesOut: input.readonly}),
    /^required menu dismissal controls failed; cleanup is not Escape\b/,
  );

  assertAttemptOrder(report);
  assert.deepEqual(
    report.attempts.flatMap(attempt => attempt.failedControls).map(({scenario, readonly, checkpoint}) => (
      [scenario, readonly, checkpoint]
    )),
    ['delete', 'duplicate', 'dismiss-wheel'].flatMap(scenario => (
      ['finished', 'settled', 'escape-wait'].map(checkpoint => [scenario, true, checkpoint])
    )),
  );
  for (const {trial} of report.attempts.filter(attempt => attempt.readonly)) {
    assert.ok(trial.escaped.menu);
    assert.equal(trial.escapeDismissalTimedOut, true);
    assert.equal(trial.cleanup.method, 'outside-click');
    assert.equal(trial.cleanup.after.menu, null);
  }
});
