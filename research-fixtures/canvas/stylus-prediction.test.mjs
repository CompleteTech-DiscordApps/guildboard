import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import test from 'node:test';
import {createStylusPredictionBuffer} from './stylus-prediction.mjs';

const point = (timeStamp, x, y = x) => ({timeStamp, x, y});
const begin = (buffer, pointerId = 1, gestureGeneration = 1) =>
  buffer.begin({pointerId, gestureGeneration});
const update = (buffer, samples, predictedSamples = [], pointerId = 1, gestureGeneration = 1) =>
  buffer.update({pointerId, gestureGeneration, samples, predictedSamples});
const read = (buffer, pointerId = 1, gestureGeneration = 1) =>
  buffer.read({pointerId, gestureGeneration});

test('keeps confirmed samples separate from an overshooting predicted tail', () => {
  const buffer = createStylusPredictionBuffer();
  begin(buffer);
  update(buffer, [point(10, 10)], [point(11, 12), point(14, 20)]);
  assert.deepEqual(read(buffer), {
    confirmed: [point(10, 10)],
    preview: [point(11, 12), point(14, 20)],
  });
  assert.deepEqual(buffer.finish({pointerId: 1, gestureGeneration: 1}), [point(10, 10)]);
});

test('a real update replaces prediction and keeps only predictions newer than the real tail', () => {
  const buffer = createStylusPredictionBuffer();
  begin(buffer);
  update(buffer, [point(5, 1)], [point(6, 2), point(7, 3)]);
  update(buffer, [point(7, 4)], [point(6, 90), point(7, 91), point(8, 5)]);
  assert.deepEqual(read(buffer), {
    confirmed: [point(5, 1), point(7, 4)],
    preview: [point(8, 5)],
  });
});

test('accepts equal timestamps while preserving input order', () => {
  const buffer = createStylusPredictionBuffer();
  begin(buffer);
  update(buffer, [point(2, 20), point(2, 21)], [point(3, 30), point(3, 31)]);
  assert.deepEqual(read(buffer), {
    confirmed: [point(2, 20), point(2, 21)],
    preview: [point(3, 30), point(3, 31)],
  });
});

test('isolates interleaved pointer identities and gesture generations', () => {
  const buffer = createStylusPredictionBuffer();
  begin(buffer, 3, 8);
  begin(buffer, 4, 2);
  update(buffer, [point(1, 30)], [point(2, 31)], 3, 8);
  update(buffer, [point(1, 40)], [point(2, 41)], 4, 2);
  assert.deepEqual(read(buffer, 3, 8), {
    confirmed: [point(1, 30)], preview: [point(2, 31)],
  });
  assert.deepEqual(read(buffer, 4, 2), {
    confirmed: [point(1, 40)], preview: [point(2, 41)],
  });
});

test('pointer ID reuse requires a newer gesture generation and drops old state', () => {
  const buffer = createStylusPredictionBuffer();
  begin(buffer, 5, 1);
  update(buffer, [point(1, 10)], [point(2, 20)], 5, 1);
  begin(buffer, 5, 2);
  assert.deepEqual(read(buffer, 5, 2), {confirmed: [], preview: []});
  assert.deepEqual(update(buffer, [point(3, 99)], [point(4, 99)], 5, 1), {
    confirmed: [], preview: [],
  });
  update(buffer, [point(1, 50)], [], 5, 2);
  assert.deepEqual(read(buffer, 5, 2), {confirmed: [point(1, 50)], preview: []});
});

test('cancel and lost capture clear previews and fence late batches', () => {
  for (const endGesture of ['cancel', 'lostCapture']) {
    const buffer = createStylusPredictionBuffer();
    begin(buffer, 7, 1);
    update(buffer, [point(1, 10)], [point(2, 20)], 7, 1);
    assert.deepEqual(buffer[endGesture]({pointerId: 7, gestureGeneration: 1}), {
      confirmed: [point(1, 10)], preview: [],
    });
    assert.throws(() => begin(buffer, 7, 1), RangeError);
    assert.deepEqual(update(buffer, [point(3, 30)], [point(4, 40)], 7, 1), {
      confirmed: [], preview: [],
    });
  }
});

test('rejects malformed batches atomically and leaves the prior preview intact', () => {
  const buffer = createStylusPredictionBuffer({maxTotalPoints: 8});
  begin(buffer);
  update(buffer, [point(1, 1)], [point(2, 2)]);
  const before = read(buffer);
  const sparseMiddle = [point(2, 2), , point(2, 3)];
  const sparseFirst = [, point(2, 2)];
  const sparseLast = [point(2, 2), ,];
  for (const samples of [
    [],
    [point(NaN, 1)],
    [point(-1, 1)],
    [point(2, Infinity)],
    [point(2, 2, NaN)],
    [point(3, 3), point(2, 2)],
    [null],
    sparseMiddle,
    sparseFirst,
    sparseLast,
  ]) {
    assert.throws(() => update(buffer, samples));
    assert.deepEqual(read(buffer), before);
  }
  for (const predictedSamples of [sparseMiddle, sparseFirst, sparseLast]) {
    assert.throws(() => update(buffer, [point(2, 3)], predictedSamples));
    assert.deepEqual(read(buffer), before);
  }
  assert.deepEqual(update(buffer, [point(2, 3)], [point(1, 4)]), {
    confirmed: [...before.confirmed, point(2, 3)],
    preview: [],
  });
});

test('enforces batch and retained point limits without partial state changes', () => {
  assert.throws(() => createStylusPredictionBuffer({maxTotalPoints: 0}), RangeError);
  const buffer = createStylusPredictionBuffer({maxTotalPoints: 3, maxBatchPoints: 2});
  begin(buffer);
  update(buffer, [point(1, 1)], [point(2, 2)]);
  const before = read(buffer);
  assert.throws(() => update(buffer, [point(3, 3), point(4, 4)], [point(5, 5)]), RangeError);
  assert.throws(() => update(buffer, [point(3, 3), point(4, 4), point(5, 5)]), RangeError);
  assert.deepEqual(read(buffer), before);
});

test('finished and cancelled gestures release retained points across pointer IDs', () => {
  const source = `
    import {createStylusPredictionBuffer} from ${JSON.stringify(new URL('./stylus-prediction.mjs', import.meta.url).href)};
    const buffer = createStylusPredictionBuffer({maxTotalPoints: 4096, maxBatchPoints: 4096});
    const samples = Array.from({length: 4096}, (_, i) => ({timeStamp: i, x: i, y: i}));
    for (let pointerId = 0; pointerId < 200; pointerId++) {
      buffer.begin({pointerId, gestureGeneration: 1});
      buffer.update({pointerId, gestureGeneration: 1, samples});
      if (pointerId % 2) buffer.finish({pointerId, gestureGeneration: 1});
      else buffer.cancel({pointerId, gestureGeneration: 1});
    }
    global.gc();
    process.stdout.write(String(process.memoryUsage().heapUsed));
  `;
  const result = spawnSync(process.execPath, [
    '--expose-gc', '--max-old-space-size=1024', '--input-type=module', '-e', source,
  ], {encoding: 'utf8', timeout: 60000});
  assert.equal(result.status, 0, result.stderr);
  assert.ok(Number(result.stdout) < 20 * 1024 * 1024,
    `ended gestures retained too much heap: ${result.stdout} bytes`);
});

test('returns immutable snapshots and immutable finish output', () => {
  const buffer = createStylusPredictionBuffer();
  begin(buffer);
  const snapshot = update(buffer, [point(1, 1)], [point(2, 2)]);
  assert.equal(Object.isFrozen(snapshot), true);
  assert.equal(Object.isFrozen(snapshot.confirmed), true);
  assert.equal(Object.isFrozen(snapshot.confirmed[0]), true);
  assert.throws(() => snapshot.confirmed.push(point(3, 3)), TypeError);
  assert.throws(() => { snapshot.preview[0].x = 100; }, TypeError);
  const finished = buffer.finish({pointerId: 1, gestureGeneration: 1});
  assert.equal(Object.isFrozen(finished), true);
  assert.equal(Object.isFrozen(finished[0]), true);
  assert.deepEqual(finished, [point(1, 1)]);
});

test('validates pointer identity and generation before starting a gesture', () => {
  const buffer = createStylusPredictionBuffer();
  for (const identity of [
    {pointerId: -1, gestureGeneration: 1},
    {pointerId: 1.5, gestureGeneration: 1},
    {pointerId: 1, gestureGeneration: 0},
    {pointerId: 1, gestureGeneration: Number.MAX_SAFE_INTEGER + 1},
  ]) assert.throws(() => buffer.begin(identity));
});
