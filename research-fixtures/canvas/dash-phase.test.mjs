import assert from 'node:assert/strict';
import test from 'node:test';
import { phaseVisibleRuns } from './dash-phase.mjs';

const segment = (x1, y1, x2, y2) => ({ from: { x: x1, y: y1 }, to: { x: x2, y: y2 } });
const item = (sourceSegmentIndex, entryFraction = 0, exitFraction = 1) => ({
  sourceSegmentIndex,
  entryFraction,
  exitFraction,
});
const runs = (...recordsByRun) => ({
  supported: true,
  runs: recordsByRun.map((segments) => ({ segments })),
});
const phase = (segments, clipped, pattern = [3, 2], offset = 0) =>
  phaseVisibleRuns(segments, clipped, pattern, offset);
const records = (result) => result.runs.flatMap((run) => run.segments);

test('alternating visible and hidden spans use full source-path distance', () => {
  const path = [
    segment(0, 5, 4, 5),
    segment(4, 5, 14, 5),
    segment(14, 5, 14, 15),
    segment(14, 15, 20, 15),
    segment(20, 15, 20, 0),
  ];
  const clipped = runs([item(0), item(1, 0, 0.6)], [item(4, 1 / 3, 1)]);
  assert.deepEqual(records(phase(path, clipped)).map(({ sourceSegmentIndex, dashOffset }) =>
    [sourceSegmentIndex, dashOffset]), [[0, 0], [1, 4], [4, 0]]);
});

test('includes the invisible prefix of a clipped first segment and initial offset', () => {
  const path = [segment(-7, 5, 7, 5)];
  const result = phase(path, runs([item(0, 0.5, 1)]), [3, 2], 1);
  assert.deepEqual(records(result).map(({ dashOffset }) => dashOffset), [3]);
});

test('duplicates odd patterns so dash and gap parity repeats consistently', () => {
  const result = phase([segment(0, 0, 12, 0)], runs([item(0)]), [2, 1, 4]);
  assert.equal(result.cycleLength, 14);
  assert.deepEqual(result.pattern, [2, 1, 4, 2, 1, 4]);
});

test('repeated points add no distance and a corner contact retains its path phase', () => {
  const repeated = [segment(1, 1, 1, 1), segment(1, 1, 4, 1)];
  assert.deepEqual(records(phase(repeated, runs([item(0), item(1)])))
    .map(({ dashOffset }) => dashOffset), [0, 0]);

  const corner = [segment(-2, 2, 2, -2)];
  const cornerResult = phase(corner, runs([item(0, 0.5, 0.5)]));
  const cornerRecord = records(cornerResult)[0];
  assert.equal(cornerRecord.entryFraction, 0.5);
  assert.equal(cornerRecord.exitFraction, 0.5);
  assert.ok(Math.abs(cornerRecord.dashOffset - Math.sqrt(32) / 2) < 1e-12);
});

test('shifted viewports produce the phase at each original path distance', () => {
  const path = [segment(-20, 5, 20, 5)];
  const left = phase(path, runs([item(0, 0.25, 0.4)]));
  const right = phase(path, runs([item(0, 23 / 40, 0.725)]));
  assert.equal(records(left)[0].dashOffset, 0);
  assert.equal(records(right)[0].dashOffset, 3);
});

test('very long hidden spans stay compact and do not mutate source geometry', () => {
  const path = [
    segment(0, 2, 3, 2),
    segment(3, 2, 3, 1_000_000_000_002),
    segment(3, 1_000_000_000_002, 1_000_000_000_003, 1_000_000_000_002),
    segment(1_000_000_000_003, 1_000_000_000_002, 1_000_000_000_003, 2),
  ];
  const original = structuredClone(path);
  const clipped = runs([item(0), item(1, 0, 3 / 1_000_000_000_000)],
    [item(3, 999_999_999_997 / 1_000_000_000_000, 1)]);
  const result = phase(path, clipped);
  assert.equal(records(result).length, 3);
  assert.equal(records(result).at(-1).dashOffset, 0);
  assert.deepEqual(path, original);
});

test('rejects invalid patterns, source geometry and clipping records', () => {
  const path = [segment(0, 0, 1, 0)];
  const clipped = runs([item(0)]);
  for (const pattern of [[], [0, 1], [-1, 2], [Infinity, 2], new Array(1025).fill(1)]) {
    assert.equal(phase(path, clipped, pattern).reason, 'invalid-pattern');
  }
  assert.equal(phase(path, clipped, [1, 1], NaN).reason, 'invalid-pattern');
  assert.equal(phase([segment(-Number.MAX_VALUE, 0, Number.MAX_VALUE, 0)], clipped).reason,
    'invalid-segment');
  assert.equal(phase(path, runs([item(3)])).reason, 'invalid-clipping');
});
