import assert from 'node:assert/strict';
import test from 'node:test';
import { createPointerBatchTrace } from './pointer-batches.mjs';
import { auditFreehandPauseGaps } from './scene-freehand-pause-gaps.mjs';

const point = (timeStamp, x, pointerId = 7, pressure = null) =>
  ({ timeStamp, x, y: 0, pointerId, pressure });
const contact = (start, end, pointerId = 7) => ({ pointerId, start, end });
const cancel = (after, pointerId = 7) => ({ pointerId, after });

test('only adjacent vertices in the same rendered run can bridge a lift', () => {
  const source = {
    samples: [point(0, 0), point(1, 4, 7, 0), point(1, 4, 7, 0), point(2, 9)],
    contacts: [contact(0, 1), contact(2, 3)],
  };
  const split = auditFreehandPauseGaps({ ...source, runs: [[0, 1], [2, 3]] });
  assert.deepEqual(split.bridges, []);
  const joined = auditFreehandPauseGaps({ ...source, runs: [[0], [0, 1, 2, 3], [0, 3]] });
  assert.deepEqual(joined.bridges, [
    { runIndex: 1, segmentIndex: 1, from: 1, to: 2, reasons: ['lift'] },
    { runIndex: 2, segmentIndex: 0, from: 0, to: 3, reasons: ['lift'] },
  ]);
  assert.deepEqual(joined.previews[1].points.map(p => p.contactIndex), [0, 0, 1, 1]);
});

test('cancellation cuts the recorded interval immediately and reuse starts a fresh contact', () => {
  const source = {
    samples: [point(1, 0), point(2, 1), point(2, 2), point(2, 3), point(3, 4)],
    contacts: [contact(0, 2), contact(3, 4)],
    cancellations: [cancel(1)],
  };
  const separate = auditFreehandPauseGaps({ ...source, runs: [[0, 1], [3, 4]] });
  assert.deepEqual(separate.bridges, []);
  const joined = auditFreehandPauseGaps({ ...source, runs: [[0, 1, 2], [1, 3, 4]] });
  assert.deepEqual(joined.bridges, [
    { runIndex: 0, segmentIndex: 1, from: 1, to: 2, reasons: ['cancel'] },
    { runIndex: 1, segmentIndex: 0, from: 1, to: 3, reasons: ['cancel'] },
  ]);
  assert.deepEqual(joined.previews[0].points.map(p => p.role), ['pen', 'pen', 'after-cancel']);
  assert.equal(joined.previews[1].points[1].role, 'pen');
});

test('all directed edges agree with a direct scan of the recorded breaks', () => {
  const samples = Array.from({ length: 8 }, (_, y) => ({ pointerId: 'pen', timeStamp: 0, x: 2, y }));
  const runs = samples.flatMap((_, from) => samples.map((_, to) => [from, to]));
  const result = auditFreehandPauseGaps({
    samples, runs,
    contacts: [contact(0, 2, 'pen'), contact(3, 4, 'pen'), contact(5, 7, 'pen')],
    cancellations: [cancel(0, 'pen'), cancel(6, 'pen')],
  });
  // Indices 1 and 2 are a cancelled tail. Neither edge of that tail may
  // connect to valid ink. The second contact ends normally after 4.
  const expected = [];
  for (const [runIndex, [from, to]] of runs.entries()) {
    const crosses = after => Math.min(from, to) <= after && after < Math.max(from, to);
    const reasons = [];
    if (crosses(4)) reasons.push('lift');
    if ([0, 2, 6].some(crosses)) reasons.push('cancel');
    if (reasons.length) expected.push({ runIndex, segmentIndex: 0, from, to, reasons });
    assert.equal(result.previews[runIndex].kind, from === to ? 'stationary' : 'moving');
    assert.equal(result.previews[runIndex].points[1].pressure, null);
  }
  assert.deepEqual(result.bridges, expected);
});

test('a segment skipping whole contacts reports both kinds of interruption once', () => {
  const result = auditFreehandPauseGaps({
    samples: [point(1, 3), point(1, 3), point(1, 3), point(1, 3)],
    contacts: [contact(0, 0), contact(1, 1), contact(2, 2), contact(3, 3)],
    cancellations: [cancel(1)],
    runs: [[0, 1, 2, 3], [0, 3], [3, 0]],
  });
  assert.deepEqual(result.bridges, [
    { runIndex: 0, segmentIndex: 0, from: 0, to: 1, reasons: ['lift'] },
    { runIndex: 0, segmentIndex: 1, from: 1, to: 2, reasons: ['cancel'] },
    { runIndex: 0, segmentIndex: 2, from: 2, to: 3, reasons: ['lift'] },
    { runIndex: 1, segmentIndex: 0, from: 0, to: 3, reasons: ['lift', 'cancel'] },
    { runIndex: 2, segmentIndex: 0, from: 3, to: 0, reasons: ['lift', 'cancel'] },
  ]);
});

test('interleaved navigation and a second pen have independent contact histories', () => {
  const source = {
    samples: [point(0, 0), point(1, 1, 0), point(2, 2, 8), point(3, 3), point(4, 4, 8)],
    contacts: [contact(0, 3), { ...contact(1, 1, 0), role: 'navigation' }, contact(2, 4, 8)],
    cancellations: [cancel(1, 0)],
  };
  assert.deepEqual(auditFreehandPauseGaps({ ...source, runs: [[0, 3], [2, 4]] }).bridges, []);
  const joined = auditFreehandPauseGaps({ ...source, runs: [[0, 2, 3], [0, 1]] });
  assert.deepEqual(joined.bridges, [
    { runIndex: 0, segmentIndex: 0, from: 0, to: 2, reasons: ['pointer-change'] },
    { runIndex: 0, segmentIndex: 1, from: 2, to: 3, reasons: ['pointer-change'] },
    { runIndex: 1, segmentIndex: 0, from: 0, to: 1, reasons: ['pointer-change'] },
  ]);
  assert.equal(joined.previews[1].points[1].role, 'navigation');
});

test('a long pause, a callback boundary and zero pressure do not end contact', () => {
  const trace = createPointerBatchTrace();
  const transform = { editorOffset: { x: 0, y: 0 }, viewport: { zoom: 2, scrollX: 0, scrollY: 0 } };
  const at = (timeStamp, clientX, pressure) => ({ timeStamp, clientX, clientY: 0, pressure });
  trace.consume({
    ...transform,
    event: at(2, 4, 0),
    coalescedEvents: [at(2, 4, 0.8), at(1, 0), at(2, 2, 1)],
    predictedEvents: [at(3, 100, 1)],
  });
  trace.consume({ ...transform, event: at(1_000_000, 6, 0) });
  const samples = trace.read().confirmed.map(p => ({ ...p, pointerId: 7 }));
  const result = auditFreehandPauseGaps({ samples, contacts: [contact(0, 3)], runs: [[0, 1, 2, 3]] });
  assert.deepEqual(result.bridges, []);
  assert.equal(result.previews[0].kind, 'moving');
  assert.deepEqual(result.previews[0].points.map(p => [p.timeStamp, p.x, p.pressure]), [
    [1, 0, null], [2, 1, 1], [2, 2, 0], [1_000_000, 3, 0],
  ]);
  const split = auditFreehandPauseGaps({
    samples, contacts: [contact(0, 1), contact(2, 3)], runs: [[0, 1, 2, 3]],
  });
  assert.deepEqual(split.bridges, [
    { runIndex: 0, segmentIndex: 1, from: 1, to: 2, reasons: ['lift'] },
  ]);
});

test('a stationary tap has evidence even with zero pressure and no segment', () => {
  const source = { samples: [point(2, 5, 7, 0), point(4, 5)], contacts: [contact(0, 1)] };
  const observed = auditFreehandPauseGaps({ ...source, runs: [[], [0], [0, 1]] });
  assert.equal(observed.status, 'analyzed');
  assert.deepEqual(observed.previews.map(p => p.kind), ['empty', 'stationary', 'stationary']);
  assert.deepEqual(observed.previews[1].points, [
    { sampleIndex: 0, contactIndex: 0, pointerId: 7, role: 'pen', timeStamp: 2, x: 5, y: 0, pressure: 0 },
  ]);
  assert.deepEqual(observed.bridges, []);
  for (const runs of [[], [[]]]) {
    assert.equal(auditFreehandPauseGaps({ ...source, runs }).status, 'no-observations');
  }
  assert.deepEqual(auditFreehandPauseGaps({ samples: [], contacts: [], runs: [] }), {
    status: 'no-observations', previews: [], bridges: [],
  });
});

function freeze(value) {
  if (value && typeof value === 'object') {
    for (const child of Object.values(value)) freeze(child);
    Object.freeze(value);
  }
  return value;
}

test('frozen sources, duplicate vertices, separate previews and repeat calls are independent', () => {
  const input = freeze({
    samples: [point(1, 3), point(2, 4)], contacts: [contact(0, 0), contact(1, 1)],
    cancellations: [cancel(0)], runs: [[0, 0, 1], [0, 1]],
  });
  const before = structuredClone(input);
  const result = auditFreehandPauseGaps(input);
  const expected = structuredClone(result);
  assert.deepEqual(result.bridges, [
    { runIndex: 0, segmentIndex: 1, from: 0, to: 1, reasons: ['cancel'] },
    { runIndex: 1, segmentIndex: 0, from: 0, to: 1, reasons: ['cancel'] },
  ]);
  result.previews[0].points[0].x = 999;
  result.previews[0].points.pop();
  result.bridges[0].reasons.length = 0;
  assert.equal(result.previews[0].points[1].x, 3);
  assert.deepEqual(result.previews[1], expected.previews[1]);
  assert.deepEqual(result.bridges[1], expected.bridges[1]);
  assert.deepEqual(input, before);
  assert.deepEqual(auditFreehandPauseGaps(input), expected);
});

test('malformed samples, ambiguous contact membership and invalid references are rejected', () => {
  const source = {
    samples: [point(0, 2), point(1, 3)], contacts: [contact(0, 1)], runs: [[0, 1]],
  };
  for (const bad of [
    { x: NaN }, { y: Infinity }, { x: -1_000_001 }, { timeStamp: -1 }, { timeStamp: Infinity },
    { pressure: -0.1 }, { pressure: 1.1 }, { pressure: '0' }, { pressure: NaN },
    { pointerId: -1 }, { pointerId: '' }, { pointerId: 'a'.repeat(129) },
  ]) {
    const p = { ...source.samples[0], ...bad };
    assert.throws(() => auditFreehandPauseGaps({
      samples: [p], contacts: [contact(0, 0, p.pointerId)], runs: [[0]],
    }), /sample/);
  }
  for (const change of [
    { samples: [point(2, 3), point(1, 3)] }, { samples: Array(2) }, { samples: null },
    { contacts: [] }, { contacts: [contact(0, 0)] }, { contacts: [contact(1, 0)] },
    { contacts: [contact(0, 1), contact(1, 1)] }, { contacts: [contact(0, 2)] },
    { contacts: [contact(0, 1, 9)] }, { contacts: [{ ...contact(0, 1), role: 'unknown' }] },
    { cancellations: [cancel(1, 8)] }, { cancellations: [cancel(2)] },
    { cancellations: [cancel(0), cancel(1)] }, { cancellations: [cancel(1), cancel(1)] },
    { runs: [[0, 1], [2]] }, { runs: [[-1]] }, { runs: [[0.5]] }, { runs: [['0']] },
    { runs: [Array(1)] }, { runs: [null] }, { runs: null },
  ]) {
    const input = freeze({ ...source, ...change });
    const before = structuredClone(input);
    assert.throws(() => auditFreehandPauseGaps(input), RangeError);
    assert.deepEqual(input, before);
  }
});

test('source counts and the combined vertex budget are bounded, including sparse arrays', () => {
  const count = 4096;
  const input = {
    samples: Array.from({ length: count }, (_, i) => point(i, i)),
    contacts: Array.from({ length: count }, (_, i) => contact(i, i)),
    cancellations: Array.from({ length: count }, (_, i) => cancel(i)),
    runs: [Array.from({ length: count }, (_, i) => i)],
  };
  const result = auditFreehandPauseGaps(input);
  assert.equal(result.bridges.length, count - 1);
  assert.deepEqual(result.bridges.at(-1), {
    runIndex: 0, segmentIndex: count - 2, from: count - 2, to: count - 1, reasons: ['cancel'],
  });
  for (const field of ['samples', 'contacts', 'cancellations', 'runs']) {
    assert.throws(() => auditFreehandPauseGaps({ ...input, [field]: Array(count + 1) }), /limit/);
  }
  assert.throws(() => auditFreehandPauseGaps({
    ...input, runs: [Array(2048).fill(0), Array(2049).fill(1)],
  }), /limit/);
  assert.throws(() => auditFreehandPauseGaps({ ...input, runs: [Array(count + 1)] }), /limit/);
});
