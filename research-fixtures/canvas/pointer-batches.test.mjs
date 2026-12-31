import assert from 'node:assert/strict';
import test from 'node:test';
import {createPointerBatchTrace} from './pointer-batches.mjs';

const transform = (zoom = 1, scrollX = 0, scrollY = 0) => ({
  editorOffset: {x: 0, y: 0},
  viewport: {scrollX, scrollY, zoom},
});
const sample = (timeStamp, clientX, clientY, pressure = 0.5) => ({
  timeStamp, clientX, clientY, pressure,
});
const batch = (event, options = {}) => ({event, ...transform(), ...options});

test('accepts a dispatched move when coalescing is unavailable', () => {
  const trace = createPointerBatchTrace();
  trace.consume(batch(sample(1, 10, 20, 0)));
  assert.deepEqual(trace.read().confirmed, [
    {timeStamp: 1, x: 10, y: 20, pressure: 0},
  ]);
});

test('uses the viewport captured for each batch when zoom changes', () => {
  const trace = createPointerBatchTrace();
  trace.consume(batch(sample(1, 100, 50), transform(1, 0, 0)));
  trace.consume(batch(sample(2, 100, 50), transform(2, 10, 5)));
  assert.deepEqual(trace.read().confirmed.map(({x, y}) => ({x, y})), [
    {x: 100, y: 50}, {x: 40, y: 20},
  ]);
});

test('orders coalesced and dispatched samples by time and keeps equal-time distinct positions', () => {
  const trace = createPointerBatchTrace();
  trace.consume(batch(sample(3, 30, 0), {
    coalescedEvents: [sample(2, 20, 0), sample(1, 10, 0), sample(2, 21, 0)],
  }));
  assert.deepEqual(trace.read().confirmed.map(({timeStamp, x}) => [timeStamp, x]), [
    [1, 10], [2, 20], [2, 21], [3, 30],
  ]);
});

test('does not duplicate the dispatched endpoint when it appears in coalesced samples', () => {
  const trace = createPointerBatchTrace();
  const endpoint = sample(5, 50, 60, 0.8);
  trace.consume(batch(endpoint, {coalescedEvents: [sample(4, 40, 50), {...endpoint}]}));
  assert.deepEqual(trace.read().confirmed.map(({timeStamp, x, pressure}) => [timeStamp, x, pressure]), [
    [4, 40, 0.5], [5, 50, 0.8],
  ]);
});

test('keeps predictions separate and replaces or cancels them without changing confirmed geometry', () => {
  const trace = createPointerBatchTrace();
  trace.consume(batch(sample(1, 1, 1), {predictedEvents: [sample(2, 2, 2)]}));
  assert.equal(trace.read().confirmed.length, 1);
  assert.equal(trace.read().predicted.length, 1);
  trace.consume(batch(sample(3, 3, 3)));
  assert.deepEqual(trace.read().predicted, []);
  trace.consume(batch(sample(4, 4, 4), {predictedEvents: [sample(5, 5, 5)]}));
  trace.cancel();
  assert.deepEqual(trace.read().predicted, []);
  assert.deepEqual(trace.read().confirmed.map(({x}) => x), [1, 3, 4]);
});

test('rejects malformed timestamps atomically', () => {
  const trace = createPointerBatchTrace();
  trace.consume(batch(sample(1, 1, 1), {predictedEvents: [sample(2, 2, 2)]}));
  const before = trace.read();
  for (const timeStamp of [NaN, Infinity, -1, '2', null]) {
    assert.throws(() => trace.consume(batch(sample(timeStamp, 9, 9))), RangeError);
    assert.deepEqual(trace.read(), before);
  }
  assert.throws(() => trace.consume(batch(sample(2, 9, 9), {
    coalescedEvents: [sample(3, 3, 3)],
  })), RangeError);
  assert.deepEqual(trace.read(), before);
});

test('enforces the total confirmed point limit without partial append', () => {
  const trace = createPointerBatchTrace({maxTotalPoints: 3});
  trace.consume(batch(sample(1, 1, 1), {coalescedEvents: [sample(0, 0, 0)]}));
  const before = trace.read();
  assert.throws(() => trace.consume(batch(sample(4, 4, 4), {
    coalescedEvents: [sample(2, 2, 2), sample(3, 3, 3)],
  })), RangeError);
  assert.deepEqual(trace.read(), before);
});

test('rejects invalid pressure and malformed coordinate input', () => {
  const trace = createPointerBatchTrace();
  for (const input of [
    batch(sample(1, 1, 1, -0.1)),
    batch(sample(1, 1, 1, 1.1)),
    batch({...sample(1, 1, 1), clientX: NaN}),
    {event: sample(1, 1, 1), editorOffset: {x: 0, y: 0}, viewport: {zoom: 0}},
  ]) assert.throws(() => trace.consume(input));
  assert.deepEqual(trace.read().confirmed, []);
});
