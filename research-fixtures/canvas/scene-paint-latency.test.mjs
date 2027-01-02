import assert from 'node:assert/strict';
import test from 'node:test';
import { measureScenePaintLatency } from './scene-paint-latency.mjs';

const trace = (overrides = {}) => ({
  inputs: [
    { id: 'input-a', at: 10 },
    { id: 'input-b', at: 14 },
    { id: 'cancelled', at: 18, status: 'cancelled' },
    { id: 'superseded', at: 20, status: 'superseded' },
    { id: 'missing', at: 25 },
  ],
  frames: [
    { id: 'frame-old', finishedAt: 60, inputIds: ['input-a', 'input-b'] },
    { id: 'frame-new', finishedAt: 45, inputIds: ['input-a'] },
    { id: 'frame-cancelled', finishedAt: 30, inputIds: ['cancelled'] },
    { id: 'frame-superseded', finishedAt: 32, inputIds: ['superseded'] },
  ],
  presentations: [
    { frameId: 'frame-new', at: 80 },
    { frameId: 'frame-old', at: 95 },
    { frameId: 'frame-new', at: 83 },
    { frameId: 'frame-cancelled', at: 35 },
    { frameId: 'frame-superseded', at: 40 },
  ],
  backgroundIntervals: [{ start: 50, end: 70 }],
  ...overrides,
});

test('correlates multiple inputs to the first frame that actually presented their effects', () => {
  const result = measureScenePaintLatency(trace());
  assert.deepEqual(result.samples.map(({ inputId, outcome }) => [inputId, outcome]), [
    ['input-a', 'painted'], ['input-b', 'painted'], ['cancelled', 'cancelled'],
    ['superseded', 'superseded'], ['missing', 'unpresented'],
  ]);
  assert.deepEqual(result.samples.slice(0, 2).map(sample => [
    sample.preview.frameId, sample.preview.presentedAt, sample.rawDurationMs,
    sample.foregroundDurationMs,
  ]), [
    ['frame-new', 80, 70, 50],
    ['frame-old', 95, 81, 61],
  ]);
  assert.deepEqual(result.summary.rawDurationsMs, [70, 81]);
  assert.deepEqual(result.summary.denominators, {
    inputs: 5,
    painted: 2,
    cancelledGestures: 1,
    supersededSamples: 1,
    unpresentedWork: 1,
    duplicatePresentationCallbacks: 1,
    backgroundIntervals: 1,
  });
  assert.deepEqual(result.summary.backgroundDurationMs, 20);
});

test('deduplicates callbacks and chooses presentation time rather than frame completion order', () => {
  const result = measureScenePaintLatency(trace());
  const sample = result.samples.find(entry => entry.inputId === 'input-a');
  assert.equal(sample.preview.frameId, 'frame-new');
  assert.equal(sample.preview.presentedAt, 80);
  assert.equal(result.summary.duplicatePresentationCallbacks, 1);
});

test('background duration is unioned across overlapping intervals and clipped to each sample', () => {
  const result = measureScenePaintLatency(trace({
    inputs: [{ id: 'one', at: 0 }],
    frames: [{ id: 'f', finishedAt: 5, inputIds: ['one'] }],
    presentations: [{ frameId: 'f', at: 30 }],
    backgroundIntervals: [
      { start: 5, end: 15 }, { start: 10, end: 20 }, { start: 40, end: 50 },
    ],
  }));
  assert.equal(result.samples[0].rawDurationMs, 30);
  assert.equal(result.samples[0].foregroundDurationMs, 15);
  assert.equal(result.summary.backgroundDurationMs, 25);
});

test('allows a frozen trace, leaves it unchanged, and returns detached previews', () => {
  const source = trace();
  const before = structuredClone(source);
  const deepFreeze = value => {
    if (value && typeof value === 'object') {
      Object.freeze(value);
      for (const child of Object.values(value)) deepFreeze(child);
    }
    return value;
  };
  deepFreeze(source);

  const result = measureScenePaintLatency(source);
  assert.deepEqual(source, before);
  const first = result.samples.find(entry => entry.inputId === 'input-a');
  const second = result.samples.find(entry => entry.inputId === 'input-b');
  assert.notEqual(first.preview, second.preview);
  assert.notEqual(first.preview.inputIds, second.preview.inputIds);
  first.preview.inputIds.push('detached');
  assert.deepEqual(second.preview.inputIds, ['input-a', 'input-b']);
  assert.deepEqual(source.frames[0].inputIds, ['input-a', 'input-b']);
});

test('rejects invalid, out-of-domain, duplicate and oversized observations', () => {
  for (const bad of [
    trace({ inputs: [{ id: 'x', at: -1 }] }),
    trace({ inputs: [{ id: 'x', at: Infinity }] }),
    trace({ inputs: [{ id: 'x', at: 1 }, { id: 'x', at: 2 }] }),
    trace({ frames: [{ id: 'f', finishedAt: 10, inputIds: ['unknown'] }] }),
    trace({ presentations: [{ frameId: 'frame-new', at: 44 }] }),
    trace({ backgroundIntervals: [{ start: 8, end: 7 }] }),
    trace({ inputs: Array.from({ length: 10001 }, (_, index) => ({ id: `i-${index}`, at: 0 })) }),
  ]) {
    assert.throws(() => measureScenePaintLatency(bad));
  }
});
