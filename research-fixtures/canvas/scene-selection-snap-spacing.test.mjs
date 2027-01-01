import assert from 'node:assert/strict';
import test from 'node:test';
import { previewSelectionSnapSpacing } from './scene-selection-snap-spacing.mjs';

const box = (id, x, y, width = 10, height = 10) => ({ id, x, y, width, height });
const preview = (stationaryBounds, options = {}) => previewSelectionSnapSpacing({
  selection: [box('moving', 0, 0)],
  stationaryBounds,
  zoom: 1,
  tolerancePx: 5,
  ...options,
});

function assertNoSnap(result) {
  assert.equal(result.complete, true);
  assert.deepEqual(result.offset, { x: 0, y: 0 });
  assert.deepEqual(result.guides, []);
}

test('the full dragged selection gets one horizontal correction at a negative origin', () => {
  const selection = Object.freeze([box('a', -20, -9, 7, 6), box('b', -6, -6, 6, 11)].map(Object.freeze));
  const scene = Object.freeze([
    box('left', -34, -11, 6, 13),
    box('right', 12, -4, 21, 10),
    // Old positions of the dragged members and a tombstone would offer exact matches.
    box('a', -42, -3), box('b', 8, -3), { ...box('gone', 8, -3), isDeleted: true },
  ].map(Object.freeze));
  const before = structuredClone({ selection, scene });
  const result = preview(scene, { selection, maxComparisons: 6 });
  assert.deepEqual(result, {
    complete: true, comparisons: 6, offset: { x: 2, y: 0 },
    guides: [
      { axis: 'x', stationaryId: 'left', gap: 10, start: { x: -28, y: -1 }, end: { x: -18, y: -1 } },
      { axis: 'x', stationaryId: 'right', gap: 10, start: { x: 2, y: -1 }, end: { x: 12, y: -1 } },
    ],
  });
  assert.deepEqual(preview(scene.toReversed(), { selection: selection.toReversed() }), result);
  result.guides[0].start.x = 100;
  assert.deepEqual({ selection, scene }, before);
});

test('vertical guides measure clearances to the translated edges within the shared span', () => {
  const result = preview([box('bottom', 13, 19, 9, 5), box('top', 8, -9, 8, 6)], {
    selection: [box('moving', 10, 8, 10, 7)],
  });
  assert.deepEqual(result.offset, { x: 0, y: -3.5 });
  assert.deepEqual(result.guides, [
    { axis: 'y', stationaryId: 'top', gap: 7.5, start: { x: 14.5, y: -3 }, end: { x: 14.5, y: 4.5 } },
    { axis: 'y', stationaryId: 'bottom', gap: 7.5, start: { x: 14.5, y: 11.5 }, end: { x: 14.5, y: 19 } },
  ]);
});

test('screen tolerance includes the boundary and does not scale scene coordinates', () => {
  const bounds = [box('left', -20, 0), box('right', 24, 0)];
  for (const zoom of [0.25, 1, 2, 8]) {
    const result = preview(bounds, { zoom, tolerancePx: 2 * zoom });
    assert.deepEqual(result.offset, { x: 2, y: 0 });
    assert.deepEqual(result.guides[0].end, { x: 2, y: 5 });
    assertNoSnap(preview(bounds, { zoom, tolerancePx: 2 * zoom - 0.001 }));
  }
  assertNoSnap(preview(bounds, { zoom: 2, tolerancePx: 3 }));
  assert.equal(preview(bounds, { zoom: 0.5, tolerancePx: 3 }).offset.x, 2);
});

test('an already equal gap still shows guides at zero tolerance, including touching faces', () => {
  for (const gap of [0, 3.25]) {
    const result = preview([box('l', -10 - gap, 0), box('r', 10 + gap, 0)], { tolerancePx: 0 });
    assert.deepEqual(result.offset, { x: 0, y: 0 });
    assert.deepEqual(result.guides.map(guide => guide.gap), [gap, gap]);
  }
});

test('a pair must bracket the block and share a positive perpendicular span with it', () => {
  for (const bounds of [
    [],
    [box('one', -20, 0)],
    [box('a', -20, 0), box('b', -35, 0)],
    [box('overlap', -9, 0), box('right', 20, 0)],
    [box('left', -20, 0), box('overlap', 9, 0)],
    [box('left', -20, 10), box('right', 20, 10)],
    [box('left', -20, 0, 10, 4), box('right', 20, 4)],
    [box('left', -20, 0, 10, 4), box('right', 20, 6)],
    [box('top', -8, -20), box('bottom', 3, 20)],
    [box('moving', -20, 0), box('right', 20, 0)],
    [box('left', -20, 0), { ...box('right', 20, 0), isDeleted: true }],
  ]) assertNoSnap(preview(bounds, { tolerancePx: 100 }));
});

test('the smallest correction wins, with stable axis and ID ties in shuffled scenes', () => {
  const bounds = [
    box('z-left', -20, 0, 10, 4), box('r', 22, 0, 10, 4),
    box('a-left', -22, 6, 10, 4), box('z-right', 20, 6, 10, 4),
    box('a-right', 20, 6, 10, 4), box('top', 0, -20), box('bottom', 0, 22),
  ];
  const result = preview(bounds);
  assert.deepEqual(result.offset, { x: -1, y: 0 });
  assert.deepEqual(result.guides.map(guide => guide.stationaryId), ['a-left', 'a-right']);
  for (let i = 0; i < bounds.length; i++) {
    const shuffled = [...bounds.slice(i), ...bounds.slice(0, i)];
    assert.deepEqual(preview(shuffled), result);
    assert.deepEqual(preview(shuffled.reverse()), result);
  }
  const nearer = preview([...bounds, box('nearer', 0, 19)]);
  assert.deepEqual(nearer.offset, { x: 0, y: -0.5 });
  assert.deepEqual(nearer.guides.map(guide => guide.stationaryId), ['top', 'nearer']);
});

test('guides stop at the nearest faces, even when a farther pair is already balanced', () => {
  const result = preview([box('left', -20, 0), box('far', 20, 0), box('near', 16, 0)]);
  assert.deepEqual(result.offset, { x: -2, y: 0 });
  assert.deepEqual(result.guides.map(guide => guide.stationaryId), ['left', 'near']);
  assert.deepEqual(result.guides[1].end, { x: 16, y: 5 });
  assertNoSnap(preview([box('left', -40, 0), box('near', 12, 0), box('far', 50, 0)]));
});

test('a partial obstruction leaves usable space but the whole block must still fit', () => {
  const bounds = [box('left', -20, 0), box('right', 22, 0), box('partial', 13, 0, 5, 6)];
  const result = preview(bounds);
  assert.deepEqual(result.offset, { x: 1, y: 0 });
  assert.deepEqual(result.guides[1].end, { x: 22, y: 8 });
  // A strip below the obstruction still suggests +1, but the top can only move +0.5.
  assertNoSnap(preview([...bounds, box('closer', 10.5, 0, 2, 1)], { tolerancePx: 1 }));
});

test('edges behind the neighbours do not split or displace their visible guides', () => {
  const bounds = [box('left', -20, 0), box('right', 22, 0)];
  const split = preview([...bounds, box('behind', 50, 2, 10, 4)]);
  assert.deepEqual(split.guides, preview(bounds).guides);
  // A visible obstruction in the middle leaves two separate strips for the same pair.
  const divided = preview([...bounds, box('middle', 12, 2, 5, 4)]);
  assert.deepEqual(divided.guides[1].end, { x: 22, y: 1 });
});

test('the budget covers both axes and unpaired strips before any winner is published', () => {
  const bounds = [
    box('l', -20, 0, 10, 4), box('r', 20, 0), box('off', 30, 7),
    box('t', 0, -25), box('b', 0, 25),
  ];
  // Three horizontal faces across three strips, plus two vertical faces in one.
  const exact = preview(bounds, { maxComparisons: 11 });
  assert.equal(exact.complete, true);
  assert.equal(exact.comparisons, 11);
  assert.equal(exact.guides.length, 2);
  for (const maxComparisons of [0, 1, 2, 9, 10]) {
    for (const scene of [bounds, bounds.toReversed()]) {
      assert.deepEqual(preview(scene, { maxComparisons }), {
        complete: false, reason: 'comparison-limit', comparisons: 0, offset: { x: 0, y: 0 }, guides: [],
      });
    }
  }
  assertNoSnap(preview([bounds[0]], { maxComparisons: 0 }));
});

test('the fixture caps quadratic work even with a very large requested budget', () => {
  const left = Array.from({ length: 255 }, (_, i) => box('left' + i, -20, 0, 10, (i + 1) / 32));
  const bounds = [...left, box('right', 20, 0)];
  const exact = preview(bounds);
  assert.equal(exact.complete, true);
  assert.equal(exact.comparisons, 65_536);
  const result = preview([...bounds, box('extra', 20, 0)], { maxComparisons: Number.MAX_SAFE_INTEGER });
  assert.equal(result.reason, 'comparison-limit');
  assert.equal(result.comparisons, 0);
  assert.deepEqual(result.guides, []);
});

test('coincident bounds share a single strip and raw input sizes are bounded', () => {
  const left = Array.from({ length: 256 }, (_, i) => box('left' + i, -20, 0));
  const right = Array.from({ length: 257 }, (_, i) => box('right' + i, 20, 0));
  const result = preview([...left, ...right], { maxComparisons: 513 });
  assert.equal(result.comparisons, 513);
  assert.deepEqual(result.guides.map(guide => guide.stationaryId), ['left0', 'right0']);
  assert.throws(() => preview(new Array(10_001)), /too many bounds/);
  assert.throws(() => preview([], { selection: new Array(10_001) }), /too many bounds/);
});

test('invalid bounds, identities, zoom, tolerance and budgets fail without mutating inputs', () => {
  const valid = box('one', 0, 0);
  for (const options of [
    { selection: [] }, { selection: null }, { selection: [valid, valid] },
    { selection: [{ ...valid, isDeleted: true }] }, { selection: [box('x', 0, NaN)] },
    { stationaryBounds: null }, { stationaryBounds: [null] }, { stationaryBounds: [valid, valid] },
    { stationaryBounds: [box('', 0, 0)] }, { stationaryBounds: [box('bad', 1, 2, -1)] },
    { stationaryBounds: [box('bad', Infinity, 0)] }, { stationaryBounds: [box('bad', 1_000_001, 0)] },
    { stationaryBounds: [{ ...valid, isDeleted: 1 }] }, { stationaryBounds: new Array(1) },
    { zoom: 0 }, { zoom: -1 }, { zoom: Infinity }, { tolerancePx: -1 }, { tolerancePx: NaN },
    { maxComparisons: -1 }, { maxComparisons: 0.5 }, { maxComparisons: 2 ** 53 },
  ]) {
    const before = structuredClone(options);
    assert.throws(() => preview([], options), { name: /^(Type|Range)Error$/ });
    assert.deepEqual(options, before);
  }
});
