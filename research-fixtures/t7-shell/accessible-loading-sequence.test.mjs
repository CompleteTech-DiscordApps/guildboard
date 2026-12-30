import test from 'node:test';
import assert from 'node:assert/strict';
import {createAccessibleLoadingSequence} from './accessible-loading-sequence.mjs';

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return {promise, resolve, reject};
}

function makeRegion(name, focusState) {
  return {
    name, present: true, hidden: name === 'recovery', dataset: {}, attributes: new Map(),
    setAttribute(key, value) { this.attributes.set(key, String(value)); },
    removeAttribute(key) { this.attributes.delete(key); },
    getAttribute(key) { return this.attributes.get(key) ?? null; },
    focus() { if (this.present) focusState.active = this; },
  };
}

function harness(loaders, options = {}) {
  const focusState = {active: null};
  const regions = Object.fromEntries(['heading', 'outline', 'editor', 'recovery']
    .map(name => [name, makeRegion(name, focusState)]));
  const sequence = createAccessibleLoadingSequence({
    regions,
    loadBoardList: loaders.loadBoardList ?? (() => Promise.resolve([])),
    loadSelectedBoard: loaders.loadSelectedBoard ?? (() => Promise.resolve(null)),
    loadRequiredAssets: loaders.loadRequiredAssets ?? (() => Promise.resolve([])),
    focusTarget: target => target?.focus(),
    ...options,
  });
  return {sequence, regions, focusState};
}
const tick = () => new Promise(resolve => setImmediate(resolve));

test('board list, selected board and required assets finish independently; focus stays stable', async () => {
  const boardList = deferred();
  const selectedBoard = deferred();
  const assets = deferred();
  const {sequence, regions, focusState} = harness({
    loadBoardList: () => boardList.promise,
    loadSelectedBoard: id => { assert.equal(id, 'board-a'); return selectedBoard.promise; },
    loadRequiredAssets: id => { assert.equal(id, 'board-a'); return assets.promise; },
  }, {selectedBoardId: 'board-a'});
  regions.editor.focus();
  const started = sequence.start();
  await tick();
  assert.equal(focusState.active, regions.editor);
  assert.deepEqual(sequence.snapshot().unavailable, ['board-list', 'selected-board', 'required-assets']);
  assert.equal(regions.heading.getAttribute('aria-busy'), 'true');
  selectedBoard.resolve({id: 'board-a', title: 'Synthetic board'});
  await tick();
  assert.equal(sequence.snapshot().selectedBoard.status, 'ready');
  assert.deepEqual(sequence.snapshot().unavailable, ['board-list', 'required-assets']);
  assert.equal(focusState.active, regions.editor);
  boardList.resolve([{id: 'board-a', title: 'Synthetic board'}]);
  await tick();
  assert.deepEqual(sequence.snapshot().unavailable, ['required-assets']);
  assert.equal(focusState.active, regions.editor);
  assets.resolve([{id: 'font'}]);
  await started;
  assert.deepEqual(sequence.snapshot().unavailable, []);
  assert.equal(focusState.active, regions.editor);
});

test('empty board list does not expose editor content', async () => {
  const {sequence, regions} = harness({loadBoardList: () => Promise.resolve([])});
  await sequence.start();
  const state = sequence.snapshot();
  assert.equal(state.boardList.status, 'empty');
  assert.deepEqual(state.boardList.value, []);
  assert.equal(state.selectedBoard.value, null);
  assert.equal(regions.editor.dataset.loadingState, 'empty');
});

test('forbidden board selection stays unavailable and hides board data', async () => {
  const {sequence} = harness({
    loadBoardList: () => Promise.resolve([{id: 'board-a'}]),
    loadSelectedBoard: () => Promise.resolve({status: 'forbidden'}),
    loadRequiredAssets: () => Promise.resolve([]),
  }, {selectedBoardId: 'board-a'});
  await sequence.start();
  const state = sequence.snapshot();
  assert.equal(state.selectedBoard.status, 'forbidden');
  assert.equal(state.selectedBoard.value, null);
  assert.ok(state.unavailable.includes('selected-board'));
});

test('offline startup offers reachable recovery and repeated retries can succeed', async () => {
  let attempts = 0;
  const {sequence, regions, focusState} = harness({
    loadBoardList: () => {
      attempts += 1;
      if (attempts < 3) return Promise.reject(new Error('offline'));
      return Promise.resolve([{id: 'board-a'}]);
    },
    loadSelectedBoard: () => Promise.resolve({id: 'board-a'}),
    loadRequiredAssets: () => Promise.resolve([]),
  }, {selectedBoardId: 'board-a'});
  await sequence.start();
  assert.equal(regions.recovery.hidden, false);
  assert.equal(focusState.active, regions.recovery);
  await sequence.retry();
  assert.equal(regions.recovery.hidden, false);
  await sequence.retry();
  assert.equal(sequence.snapshot().boardList.status, 'ready');
  assert.equal(sequence.snapshot().retries, 2);
});

test('slow required asset leaves content unavailable until completion', async () => {
  const asset = deferred();
  const {sequence, regions} = harness({
    loadBoardList: () => Promise.resolve([{id: 'board-a'}]),
    loadSelectedBoard: () => Promise.resolve({id: 'board-a', text: 'synthetic'}),
    loadRequiredAssets: () => asset.promise,
  }, {selectedBoardId: 'board-a'});
  const started = sequence.start();
  await tick();
  assert.ok(sequence.snapshot().unavailable.includes('required-assets'));
  assert.equal(regions.editor.getAttribute('aria-busy'), 'true');
  asset.resolve([{id: 'asset-a'}]);
  await started;
  assert.deepEqual(sequence.snapshot().unavailable, []);
});

test('late completion from the previous board is ignored after switching', async () => {
  const oldBoard = deferred();
  const oldAssets = deferred();
  const {sequence} = harness({
    loadBoardList: () => Promise.resolve([{id: 'board-a'}, {id: 'board-b'}]),
    loadSelectedBoard: id => id === 'board-a' ? oldBoard.promise : Promise.resolve({id, title: id}),
    loadRequiredAssets: id => id === 'board-a' ? oldAssets.promise : Promise.resolve([{id: `${id}-asset`}]),
  }, {selectedBoardId: 'board-a'});
  const started = sequence.start();
  await tick();
  await sequence.selectBoard('board-b');
  assert.equal(sequence.snapshot().selectedBoard.value.id, 'board-b');
  oldBoard.resolve({id: 'board-a', title: 'stale'});
  oldAssets.resolve([{id: 'stale-asset'}]);
  await started;
  assert.equal(sequence.snapshot().selectedBoard.value.id, 'board-b');
  assert.deepEqual(sequence.snapshot().assets.value, [{id: 'board-b-asset'}]);
});

test('focus falls back to a surviving heading if recovery target disappeared', async () => {
  const {sequence, regions, focusState} = harness({
    loadBoardList: () => Promise.reject(new Error('offline')),
  });
  regions.recovery.present = false;
  delete regions.recovery.focus;
  await sequence.start();
  assert.equal(focusState.active, regions.heading);
});
