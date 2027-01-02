import assert from 'node:assert/strict';
import test from 'node:test';
import {measureSceneFrameMemory} from './scene-frame-memory.mjs';

const allocate = (handle, width, height = 1, bytesPerPixel = 4, kind = 'backing') =>
  ({type: 'allocate', handle, width, height, bytesPerPixel, kind});
const release = handle => ({type: 'release', handle});
const retain = handle => ({type: 'retain', handle});
const draw = handle => ({type: 'draw', handle});
const frame = (number, ...events) => ({number, events});

test('counts overlapping backing replacement as the resize peak and separates traffic', () => {
  const result = measureSceneFrameMemory([
    frame(4, allocate('backing-a', 4, 2), draw('backing-a')),
    frame(5, allocate('backing-b', 4, 2), release('backing-a')),
    frame(6, release('backing-b')),
  ]);
  assert.equal(result.peakBytes, 64);
  assert.equal(result.peakFrame, 5);
  assert.deepEqual(result.peakAllocations.map(item => [item.handle, item.kind]),
    [['backing-a', 'backing'], ['backing-b', 'backing']]);
  assert.equal(result.cumulativeAllocationBytes, 64);
  assert.equal(result.outstandingBytes, 0);
  assert.deepEqual(result.outstandingAllocations, []);
});

test('release first before replacement lowers the peak while traffic stays cumulative', () => {
  const result = measureSceneFrameMemory([
    frame(0, allocate('old', 4, 2)),
    frame(1, release('old'), allocate('new', 4, 2)),
  ]);
  assert.equal(result.peakBytes, 32);
  assert.equal(result.peakFrame, 0);
  assert.equal(result.cumulativeAllocationBytes, 64);
});

test('draw reuse and shared references count one live bitmap until final release', () => {
  const result = measureSceneFrameMemory([
    frame(0, allocate('shared', 3, 2), retain('shared'), draw('shared'), draw('shared')),
    frame(1, release('shared')),
    frame(2, draw('shared'), release('shared')),
  ]);
  assert.equal(result.peakBytes, 24);
  assert.equal(result.cumulativeAllocationBytes, 24);
  assert.deepEqual(result.outstandingAllocations, []);
});

test('reports delayed release at teardown separately from allocation traffic', () => {
  const result = measureSceneFrameMemory([
    frame(0, allocate('backing', 2, 2), retain('backing')),
    frame(1, draw('backing')),
  ]);
  assert.equal(result.peakBytes, 16);
  assert.equal(result.outstandingBytes, 16);
  assert.deepEqual(result.outstandingAllocations,
    [{handle: 'backing', kind: 'backing', bytes: 16, references: 2}]);
  assert.equal(result.cumulativeAllocationBytes, 16);
});

test('preserves allocations from an interrupted render and identifies its frame', () => {
  const result = measureSceneFrameMemory([
    frame(8, allocate('surface', 5, 3)),
    {number: 9, events: [allocate('offscreen', 2, 2, 4, 'offscreen')], interrupted: true},
  ]);
  assert.equal(result.peakBytes, 76);
  assert.equal(result.peakFrame, 9);
  assert.deepEqual(result.interruptedFrames, [9]);
  assert.deepEqual(result.outstandingAllocations.map(item => [item.handle, item.kind]),
    [['offscreen', 'offscreen'], ['surface', 'backing']]);
});

test('rejects double release, unknown lifetimes and live handle reuse', () => {
  assert.throws(() => measureSceneFrameMemory([frame(0, release('missing'))]), /non-live/);
  assert.throws(() => measureSceneFrameMemory([frame(0, allocate('x', 1), release('x'), release('x'))]), /non-live/);
  assert.throws(() => measureSceneFrameMemory([
    frame(0, allocate('x', 1)), frame(1, allocate('x', 1)),
  ]), /reuses live handle/);
  assert.throws(() => measureSceneFrameMemory([
    frame(0, allocate('x', 1), retain('x'), release('x'), release('x'), release('x')),
  ]), /non-live/);
});

test('rejects unsafe dimensions and allocation or cumulative arithmetic', () => {
  assert.throws(() => measureSceneFrameMemory([frame(0, allocate('bad', Number.MAX_SAFE_INTEGER, 2))]), /pixel count/);
  assert.throws(() => measureSceneFrameMemory([frame(0, allocate('bad', Number.MAX_SAFE_INTEGER, 1, 2))]), /allocation/);
  assert.throws(() => measureSceneFrameMemory([
    frame(0, allocate('a', Number.MAX_SAFE_INTEGER, 1, 1)),
    frame(1, release('a'), allocate('b', Number.MAX_SAFE_INTEGER, 1, 1)),
  ]), /cumulative allocation traffic/);
});

test('rejects malformed traces and duplicate frame numbers', () => {
  assert.throws(() => measureSceneFrameMemory({}), /frames must be an array/);
  assert.throws(() => measureSceneFrameMemory([{number: 1, events: []}, {number: 1, events: []}]), /frame number/);
  assert.throws(() => measureSceneFrameMemory([frame(0, {type: 'wat'})]), /unknown event/);
  assert.throws(() => measureSceneFrameMemory([frame(0, allocate('zero', 0))]), /invalid dimensions/);
});
