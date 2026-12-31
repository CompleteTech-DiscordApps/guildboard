import assert from 'node:assert/strict';
import test from 'node:test';
import {FreehandStrokeAccumulator} from './scene-freehand-seams.mjs';

const trace = [
  {index: 0, x: 1, y: 2, pressure: 0},
  {index: 1, x: 1, y: 2, pressure: 0.4},
  {index: 2, x: 3, y: 4},
  {index: 3, x: 5, y: 6, pressure: 0.4},
];

function* partitions(items) {
  if (items.length === 0) { yield []; return; }
  for (let mask = 0; mask < 2 ** (items.length - 1); mask++) {
    const batches = [[]];
    for (let index = 0; index < items.length; index++) {
      batches.at(-1).push(items[index]);
      if (index < items.length - 1 && (mask & (1 << index))) batches.push([]);
    }
    yield batches;
  }
}

test('every partition of short traces produces the same ordered complete draft', () => {
  for (const samples of [trace.slice(0, 1), trace.slice(0, 2), trace.slice(0, 3), trace]) {
    let expected;
    for (const batches of partitions(samples)) {
      const accumulator = new FreehandStrokeAccumulator({maxSamples: 8});
      accumulator.start('stroke-a');
      for (const batch of batches) accumulator.appendBatch('stroke-a', batch);
      const result = accumulator.finish('stroke-a', samples.length - 1);
      assert.equal(result.status, 'complete');
      assert.deepEqual(result.samples, samples);
      expected ??= result;
      assert.deepEqual(result, expected);
    }
  }
});

test('stationary pressure changes are retained and absent pressure differs from zero', () => {
  const accumulator = new FreehandStrokeAccumulator();
  accumulator.start('pressure');
  accumulator.appendBatch('pressure', [
    {index: 0, x: 2, y: 2, pressure: 0},
    {index: 1, x: 2, y: 2, pressure: 0.5},
    {index: 2, x: 2, y: 2},
  ]);
  assert.deepEqual(accumulator.finish('pressure', 2).samples, [
    {index: 0, x: 2, y: 2, pressure: 0},
    {index: 1, x: 2, y: 2, pressure: 0.5},
    {index: 2, x: 2, y: 2},
  ]);
});

test('overlapping batches accept identical sample identities once', () => {
  const accumulator = new FreehandStrokeAccumulator();
  accumulator.start('overlap');
  accumulator.appendBatch('overlap', trace.slice(0, 3));
  accumulator.appendBatch('overlap', trace.slice(1));
  assert.deepEqual(accumulator.finish('overlap', 3).samples, trace);
});

test('conflicting repeats make the draft explicitly incomplete', () => {
  const accumulator = new FreehandStrokeAccumulator();
  accumulator.start('conflict');
  accumulator.appendBatch('conflict', [trace[0]]);
  const result = accumulator.appendBatch('conflict', [{...trace[0], x: 99}]);
  assert.equal(result.status, 'incomplete');
  assert.equal(result.reason, 'conflicting-repeat');
  assert.equal(accumulator.finish('conflict', 0).status, 'incomplete');
});

test('a hole at finish returns an incomplete draft with missing indices', () => {
  const accumulator = new FreehandStrokeAccumulator();
  accumulator.start('hole');
  accumulator.appendBatch('hole', [trace[0], trace[2]]);
  const result = accumulator.finish('hole', 2);
  assert.equal(result.status, 'incomplete');
  assert.equal(result.reason, 'missing-samples');
  assert.deepEqual(result.missing, [1]);
});

test('pointer cancellation is explicit and cannot be mistaken for a finished stroke', () => {
  const accumulator = new FreehandStrokeAccumulator();
  accumulator.start('cancel');
  accumulator.appendBatch('cancel', trace.slice(0, 2));
  const result = accumulator.cancel('cancel');
  assert.equal(result.status, 'incomplete');
  assert.equal(result.reason, 'pointer-cancelled');
  assert.equal(accumulator.finish('cancel', 1).status, 'incomplete');
});

test('capacity exhaustion produces an incomplete draft without accepting overflow', () => {
  const accumulator = new FreehandStrokeAccumulator({maxSamples: 2});
  accumulator.start('full');
  accumulator.appendBatch('full', trace.slice(0, 2));
  const result = accumulator.appendBatch('full', [trace[2]]);
  assert.equal(result.status, 'incomplete');
  assert.equal(result.reason, 'capacity');
  assert.deepEqual(result.samples, trace.slice(0, 2));
});

test('sample indices and final indices cannot exceed the configured bound', () => {
  const accumulator = new FreehandStrokeAccumulator({maxSamples: 2});
  accumulator.start('index-bound');
  const result = accumulator.appendBatch('index-bound', [{index: 2, x: 0, y: 0}]);
  assert.equal(result.status, 'incomplete');
  assert.equal(result.reason, 'capacity');
  assert.deepEqual(result.samples, []);

  const second = new FreehandStrokeAccumulator({maxSamples: 2});
  second.start('final-bound');
  second.appendBatch('final-bound', [{index: 0, x: 0, y: 0}]);
  assert.equal(second.finish('final-bound', Number.MAX_SAFE_INTEGER).reason, 'capacity');
});

test('starting a new stroke reports the old draft and carries no samples forward', () => {
  const accumulator = new FreehandStrokeAccumulator();
  accumulator.start('old');
  accumulator.appendBatch('old', trace.slice(0, 2));
  const abandoned = accumulator.start('new');
  assert.equal(abandoned.status, 'incomplete');
  assert.equal(abandoned.reason, 'replaced');
  assert.deepEqual(abandoned.samples, trace.slice(0, 2));
  assert.deepEqual(accumulator.finish('new', 0).samples, []);
});

test('foreign stroke batches cannot alter the active draft', () => {
  const accumulator = new FreehandStrokeAccumulator();
  accumulator.start('owner');
  const result = accumulator.appendBatch('other', trace);
  assert.equal(result.status, 'incomplete');
  assert.equal(result.reason, 'stroke-mismatch');
  assert.deepEqual(accumulator.finish('owner', 0).samples, []);
});

test('invalid samples and accumulator bounds fail before mutation', () => {
  assert.throws(() => new FreehandStrokeAccumulator({maxSamples: 0}), RangeError);
  const accumulator = new FreehandStrokeAccumulator();
  accumulator.start('invalid');
  assert.throws(() => accumulator.appendBatch('invalid', [{index: 0, x: Infinity, y: 0}]), TypeError);
  assert.equal(accumulator.finish('invalid', 0).reason, 'missing-samples');
});
