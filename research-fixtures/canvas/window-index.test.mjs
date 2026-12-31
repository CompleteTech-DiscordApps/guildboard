import assert from 'node:assert/strict';
import {test} from 'node:test';
import {WindowIndex} from './window-index.mjs';

function fullScan(entries, rect) {
  return [...entries]
    .filter(([, bounds]) => bounds.x <= rect.x + rect.width &&
      bounds.x + bounds.width >= rect.x && bounds.y <= rect.y + rect.height &&
      bounds.y + bounds.height >= rect.y)
    .map(([id]) => id)
    .sort();
}

test('returns deterministic candidates for negative, boundary-touching, and zero-area bounds', () => {
  const index = new WindowIndex({cellSize: 10});
  index.applyBatch([
    {id: 'z', bounds: {x: -2, y: 0, width: 2, height: 2}},
    {id: 'a', bounds: {x: 0, y: 0, width: 0, height: 0}},
    {id: 'm', bounds: {x: 10, y: 10, width: 1, height: 1}},
  ]);
  assert.deepEqual(index.query({x: 0, y: 0, width: 10, height: 10}), ['a', 'm', 'z']);
  assert.deepEqual(index.query({x: 10, y: 10, width: 0, height: 0}), ['m']);
});

test('batches insert, replace, remove, and reset without stale cell membership', () => {
  const index = new WindowIndex({cellSize: 8});
  index.applyBatch([
    {id: 'moving', bounds: {x: 0, y: 0, width: 1, height: 1}},
    {id: 'stay', bounds: {x: 32, y: 32, width: 1, height: 1}},
  ]);
  index.applyBatch([
    {id: 'moving', bounds: {x: -40, y: -40, width: 1, height: 1}},
    {id: 'stay', bounds: null},
    {id: 'new', bounds: {x: -40, y: -40, width: 2, height: 2}},
  ]);
  assert.deepEqual(index.query({x: 0, y: 0, width: 2, height: 2}), []);
  assert.deepEqual(index.query({x: -40, y: -40, width: 2, height: 2}), ['moving', 'new']);
  index.reset();
  assert.deepEqual(index.query({x: -40, y: -40, width: 2, height: 2}), []);
  assert.equal(index.size, 0);
});

test('rejects every malformed batch before changing any indexed entries', () => {
  const index = new WindowIndex({cellSize: 10});
  index.applyBatch([{id: 'kept', bounds: {x: 1, y: 1, width: 1, height: 1}}]);
  const before = index.query({x: -100, y: -100, width: 300, height: 300});
  for (const batch of [
    [{id: 'would-add', bounds: {x: 4, y: 4, width: 1, height: 1}}, {id: '', bounds: {x: 0, y: 0, width: 1, height: 1}}],
    [{id: 'kept', bounds: {x: 0, y: 0, width: -1, height: 2}}],
    [{id: 'kept', bounds: {x: Number.NaN, y: 0, width: 1, height: 1}}],
    [{id: 'kept', bounds: {x: Number.MAX_VALUE, y: 0, width: Number.MAX_VALUE, height: 1}}],
    [null],
    {},
  ]) {
    assert.throws(() => index.applyBatch(batch), TypeError);
    assert.deepEqual(index.query({x: -100, y: -100, width: 300, height: 300}), before);
  }

  const sparseBatch = [{id: 'kept', bounds: null}, ,];
  assert.throws(() => index.applyBatch(sparseBatch), TypeError);
  assert.deepEqual(index.query({x: -100, y: -100, width: 300, height: 300}), before);
  assert.equal(index.size, 1);
});

test('indexes huge bounds through a bounded overflow set', () => {
  const index = new WindowIndex({cellSize: 1, maxCellsPerEntry: 4});
  index.applyBatch([
    {id: 'huge', bounds: {x: -1e9, y: -1e9, width: 2e9, height: 2e9}},
    {id: 'local', bounds: {x: 100, y: 100, width: 0.25, height: 0.25}},
  ]);
  assert.deepEqual(index.query({x: 100, y: 100, width: 0.25, height: 0.25}), ['huge', 'local']);
  assert.deepEqual(index.query({x: 1e9, y: 1e9, width: 1, height: 1}), ['huge']);
});

test('matches an independent full scan through seeded updates, movement, deletion, and reset', () => {
  const index = new WindowIndex({cellSize: 17, maxCellsPerEntry: 12});
  const entries = new Map();
  let state = 0x51f15e;
  const random = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x100000000;
  };
  for (let step = 0; step < 1800; step++) {
    if (step === 900) {
      index.reset();
      entries.clear();
    }
    const batch = [];
    const count = 1 + Math.floor(random() * 5);
    for (let i = 0; i < count; i++) {
      const id = `id-${Math.floor(random() * 100)}`;
      if (random() < 0.24) {
        batch.push({id, bounds: null});
        entries.delete(id);
      } else {
        const bounds = {
          x: Math.floor(random() * 401) - 200,
          y: Math.floor(random() * 401) - 200,
          width: Math.floor(random() * 70),
          height: Math.floor(random() * 70),
        };
        batch.push({id, bounds});
        entries.set(id, bounds);
      }
    }
    index.applyBatch(batch);
    for (let q = 0; q < 3; q++) {
      const rect = {
        x: Math.floor(random() * 401) - 200,
        y: Math.floor(random() * 401) - 200,
        width: Math.floor(random() * 90),
        height: Math.floor(random() * 90),
      };
      const candidates = index.query(rect);
      assert.deepEqual(candidates, [...new Set(candidates)].sort());
      for (const id of fullScan(entries, rect)) assert.ok(candidates.includes(id), `step ${step} missed ${id}`);
    }
  }
});

test('reports bounded candidate examination on a sparse scene', () => {
  const index = new WindowIndex({cellSize: 10, maxCellsPerEntry: 16});
  index.applyBatch(Array.from({length: 4000}, (_, i) => ({
    id: `shape-${String(i).padStart(4, '0')}`,
    bounds: {x: i * 100, y: 0, width: 2, height: 2},
  })));
  const result = index.queryWithStats({x: 200_000, y: 0, width: 20, height: 20});
  assert.deepEqual(result.ids, ['shape-2000']);
  assert.equal(result.examined, 1);
});
