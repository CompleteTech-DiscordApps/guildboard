import assert from 'node:assert/strict';
import test from 'node:test';
import { auditPenContactBoundary } from './scene-pen-contact-boundary.mjs';

const samples = (...points) => points.map(([x, y, pressure]) => ({ x, y, pressure }));
const obs = (...events) => events;
const run = (sampleData, observations, spans) =>
  auditPenContactBoundary({ samples: sampleData, observations, spans });

test('reports a rendered span that joins two contact intervals across a lift', () => {
  const data = samples([0, 0, 0], [1, 0, 0], [2, 0, 0]);
  const result = run(data, obs(
    { type: 'begin', pointerId: 'pen-a', sampleRef: 0 },
    { type: 'move', pointerId: 'pen-a', sampleRef: 1 },
    { type: 'end', pointerId: 'pen-a' },
    { type: 'begin', pointerId: 'pen-a', sampleRef: 2 },
    { type: 'end', pointerId: 'pen-a' },
  ), [{ pointerId: 'pen-a', sampleRefs: [0, 1, 2] }]);
  assert.deepEqual(result.diagnostics, [{
    code: 'crosses-lift', spanOrdinal: 0, contactIntervalOrdinals: [0, 1], sampleRefOrdinals: [0, 1, 2],
  }]);
});

test('attributes an end sample reference to the closing contact interval', () => {
  const data = samples([0, 0, 0], [1, 0, 0], [2, 0, 0], [3, 0, 0]);
  const result = run(data, obs(
    { type: 'begin', pointerId: 'pen-a', sampleRef: 0 },
    { type: 'end', pointerId: 'pen-a', sampleRef: 1 },
    { type: 'begin', pointerId: 'pen-a', sampleRef: 2 },
    { type: 'end', pointerId: 'pen-a', sampleRef: 3 },
  ), [{ pointerId: 'pen-a', sampleRefs: [1, 2] }]);
  assert.deepEqual(result.diagnostics, [{
    code: 'crosses-lift', spanOrdinal: 0, contactIntervalOrdinals: [0, 1], sampleRefOrdinals: [1, 2],
  }]);
});

test('preserves every contact interval attributed to a reused sample reference', () => {
  const data = samples([0, 0, 0], [1, 0, 0], [2, 0, 0]);
  const result = run(data, obs(
    { type: 'begin', pointerId: 'pen-a', sampleRef: 0 },
    { type: 'move', pointerId: 'pen-a', sampleRef: 1 },
    { type: 'end', pointerId: 'pen-a' },
    { type: 'begin', pointerId: 'pen-a', sampleRef: 1 },
    { type: 'move', pointerId: 'pen-a', sampleRef: 2 },
    { type: 'end', pointerId: 'pen-a' },
  ), [{ pointerId: 'pen-a', sampleRefs: [1, 2] }]);
  assert.deepEqual(result.diagnostics, [{
    code: 'crosses-lift', spanOrdinal: 0, contactIntervalOrdinals: [0, 1], sampleRefOrdinals: [1, 2],
  }]);
});

test('zero pressure remains contact and pressure does not classify a span', () => {
  const data = samples([0, 0, 0], [1, 0, 0]);
  const result = run(data, obs(
    { type: 'begin', pointerId: 'pen-a', sampleRef: 0 },
    { type: 'move', pointerId: 'pen-a', sampleRef: 1 },
    { type: 'end', pointerId: 'pen-a' },
  ), [{ pointerId: 'pen-a', sampleRefs: [0, 1] }]);
  assert.deepEqual(result, { status: 'analyzed', diagnostics: [] });
});

test('reports hover references inside rendered spans without collapsing repeated coordinates', () => {
  const data = samples([0, 0, 0.4], [1, 0, 0], [1, 0, 0.8]);
  const result = run(data, obs(
    { type: 'begin', pointerId: 'pen-a', sampleRef: 0 },
    { type: 'move', pointerId: 'pen-a', sampleRef: 1 },
    { type: 'hover', pointerId: 'pen-a', sampleRef: 2 },
  ), [{ pointerId: 'pen-a', sampleRefs: [0, 1, 2] }]);
  assert.deepEqual(result.diagnostics, [{
    code: 'includes-hover', spanOrdinal: 0, sampleRefOrdinals: [2],
  }]);
});

test('interleaved pens keep independent contact intervals and pointer reuse starts a new one', () => {
  const data = samples([0, 0, 0], [0, 0, 0], [1, 0, 0], [1, 0, 0]);
  const result = run(data, obs(
    { type: 'begin', pointerId: 'pen-a', sampleRef: 0 },
    { type: 'begin', pointerId: 'pen-b', sampleRef: 1 },
    { type: 'end', pointerId: 'pen-a' },
    { type: 'move', pointerId: 'pen-b', sampleRef: 2 },
    { type: 'end', pointerId: 'pen-b' },
    { type: 'begin', pointerId: 'pen-a', sampleRef: 3 },
    { type: 'end', pointerId: 'pen-a' },
  ), [
    { pointerId: 'pen-a', sampleRefs: [0, 3] },
    { pointerId: 'pen-b', sampleRefs: [1, 2] },
  ]);
  assert.deepEqual(result.diagnostics, [{
    code: 'crosses-lift', spanOrdinal: 0, contactIntervalOrdinals: [0, 2], sampleRefOrdinals: [0, 3],
  }]);
});

test('reports move observations without a begin and a rendered continuation after cancellation', () => {
  const data = samples([0, 0, 0.2], [1, 0, 0.2], [2, 0, 0.2]);
  const result = run(data, obs(
    { type: 'begin', pointerId: 'pen-a', sampleRef: 0 },
    { type: 'cancel', pointerId: 'pen-a' },
    { type: 'move', pointerId: 'pen-a', sampleRef: 1 },
    { type: 'move', pointerId: 'pen-a', sampleRef: 2 },
  ), [{ pointerId: 'pen-a', sampleRefs: [0, 1, 2] }]);
  assert.deepEqual(result.diagnostics, [
    { code: 'move-without-contact', observationOrdinal: 2, sampleRefOrdinal: 1 },
    { code: 'move-without-contact', observationOrdinal: 3, sampleRefOrdinal: 2 },
    { code: 'continues-after-cancel', spanOrdinal: 0, sampleRefOrdinals: [1, 2] },
  ]);
});

test('reports a contact begin with no matching end in the observation stream', () => {
  const data = samples([0, 0, 0]);
  assert.deepEqual(run(data, obs(
    { type: 'begin', pointerId: 'pen-a', sampleRef: 0 },
  ), []), {
    status: 'analyzed', diagnostics: [{ code: 'contact-without-end', observationOrdinal: 0 }],
  });
});

test('a new contact after cancellation is a separate valid interval', () => {
  const data = samples([0, 0, 0], [1, 0, 0]);
  const result = run(data, obs(
    { type: 'begin', pointerId: 'pen-a', sampleRef: 0 },
    { type: 'cancel', pointerId: 'pen-a' },
    { type: 'begin', pointerId: 'pen-a', sampleRef: 1 },
    { type: 'end', pointerId: 'pen-a' },
  ), [{ pointerId: 'pen-a', sampleRefs: [1] }]);
  assert.deepEqual(result, { status: 'analyzed', diagnostics: [] });
});

test('input sample records are never changed', () => {
  const data = samples([0, 0, 0], [0, 0, 0]);
  const before = structuredClone(data);
  run(data, obs(
    { type: 'begin', pointerId: 'pen-a', sampleRef: 0 },
    { type: 'move', pointerId: 'pen-a', sampleRef: 1 },
    { type: 'end', pointerId: 'pen-a' },
  ), [{ pointerId: 'pen-a', sampleRefs: [0, 1] }]);
  assert.deepEqual(data, before);
});

test('malformed or out-of-range references return bounded indeterminate results', () => {
  assert.deepEqual(auditPenContactBoundary(null), { status: 'indeterminate', reason: 'invalid-input' });
  assert.deepEqual(run([], [], [{ pointerId: 'pen-a', sampleRefs: [0] }]), {
    status: 'indeterminate', reason: 'invalid-reference',
  });
  assert.deepEqual(run(samples([0, 0, 0]), obs(
    { type: 'begin', pointerId: 'pen-a', sampleRef: 4 },
  ), []), { status: 'indeterminate', reason: 'invalid-reference' });
  assert.deepEqual(run(samples([0, 0, 0]), obs(
    { type: 'launch', pointerId: 'pen-a' },
  ), []), { status: 'indeterminate', reason: 'invalid-observation' });
});
