import assert from 'node:assert/strict';
import {test} from 'node:test';
import {measureViewportPrecision} from './viewport-precision.mjs';
import {compareViewportRoundTrip} from './viewport-roundtrip.mjs';

const tolerance = {horizontal: 0, vertical: 0};

test('measures signed separation through ordinary scroll and fractional zoom', () => {
  const result = measureViewportPrecision({
    anchors: [{
      clientAnchor: {x: 30, y: 24},
      editorOffset: {x: 10, y: 4},
      viewport: {scrollX: 20, scrollY: -3, zoom: 0.5},
    }],
    horizontalDisplacement: 2,
    verticalDisplacement: -4,
    tolerance,
  });
  assert.equal(result.anchorCount, 1);
  assert.deepEqual(result.horizontal.samples[0], {
    anchorIndex: 0,
    expectedSeparation: 1,
    observedSeparation: 1,
    signedDrift: 0,
    collapsed: false,
  });
  assert.deepEqual(result.vertical.samples[0], {
    anchorIndex: 0,
    expectedSeparation: -2,
    observedSeparation: -2,
    signedDrift: 0,
    collapsed: false,
  });
  assert.equal(result.horizontal.withinTolerance, true);
  assert.equal(result.vertical.withinTolerance, true);
});

test('handles large translated origins and reports opposite signed displacements', () => {
  const result = measureViewportPrecision({
    anchors: [{
      clientAnchor: {x: 1e12, y: -1e12},
      editorOffset: {x: 0, y: 0},
      viewport: {scrollX: 0, scrollY: 0, zoom: 0.5},
    }],
    horizontalDisplacement: -2,
    verticalDisplacement: 2,
    tolerance: {horizontal: 0.01, vertical: 0.01},
  });
  assert.equal(result.horizontal.samples[0].expectedSeparation, -1);
  assert.equal(result.horizontal.samples[0].observedSeparation, -1);
  assert.equal(result.vertical.samples[0].expectedSeparation, 1);
  assert.equal(result.vertical.samples[0].observedSeparation, 1);
  assert.deepEqual(result.horizontal.collapsedSampleIndices, []);
  assert.equal(result.horizontal.worstError, 0);
});

test('reports per-axis worst signed error, collapse indices, and tolerance outcomes', () => {
  const result = measureViewportPrecision({
    anchors: [
      {clientAnchor: {x: 0, y: 0}, editorOffset: {x: 0, y: 0},
        viewport: {scrollX: 0, scrollY: 0, zoom: 1}},
      {clientAnchor: {x: 1e16, y: 1e16}, editorOffset: {x: 0, y: 0},
        viewport: {scrollX: 0, scrollY: 0, zoom: 1}},
    ],
    horizontalDisplacement: 1,
    verticalDisplacement: -1,
    tolerance: {horizontal: 0.5, vertical: 0.5},
  });
  assert.deepEqual(result.horizontal.collapsedSampleIndices, [1]);
  assert.deepEqual(result.vertical.collapsedSampleIndices, [1]);
  assert.equal(result.horizontal.collapsedCount, 1);
  assert.equal(result.horizontal.samples[1].signedDrift, -1);
  assert.equal(result.vertical.samples[1].signedDrift, 1);
  assert.equal(result.horizontal.worstError, 1);
  assert.equal(result.vertical.worstError, 1);
  assert.equal(result.horizontal.withinTolerance, false);
  assert.equal(result.vertical.withinTolerance, false);
});

test('detects adjacent scene points collapsed by projection when a round trip looks exact', () => {
  const anchor = {
    clientAnchor: {x: 1e16, y: 1e16},
    editorOffset: {x: 0, y: 0},
    viewport: {scrollX: 0, scrollY: 0, zoom: 1},
  };
  const roundTrip = compareViewportRoundTrip({before: anchor, after: anchor});
  assert.deepEqual(roundTrip.drift, {x: 0, y: 0});
  assert.equal(roundTrip.withinTolerance, true);

  const precision = measureViewportPrecision({
    anchors: [anchor],
    horizontalDisplacement: 1,
    verticalDisplacement: -1,
    tolerance,
  });
  assert.deepEqual(precision.horizontal.collapsedSampleIndices, [0]);
  assert.deepEqual(precision.vertical.collapsedSampleIndices, [0]);
  assert.equal(precision.horizontal.samples[0].observedSeparation, 0);
  assert.equal(precision.vertical.samples[0].observedSeparation, 0);
});

test('measures displacement against the projected undisplaced point after inverse precision loss', () => {
  const result = measureViewportPrecision({
    anchors: [{
      clientAnchor: {x: 1, y: 1},
      editorOffset: {x: 0, y: 0},
      viewport: {scrollX: 1e16, scrollY: 1e16, zoom: 1},
    }],
    horizontalDisplacement: 1,
    verticalDisplacement: 1,
    tolerance,
  });

  for (const axis of [result.horizontal, result.vertical]) {
    assert.equal(axis.samples[0].observedSeparation, 0);
    assert.equal(axis.samples[0].collapsed, true);
    assert.equal(axis.samples[0].signedDrift, -1);
    assert.deepEqual(axis.collapsedSampleIndices, [0]);
    assert.equal(axis.withinTolerance, false);
  }
});

test('rejects unbounded anchors, invalid tolerances, zero displacements, and nonfinite arithmetic', () => {
  const anchor = {
    clientAnchor: {x: 0, y: 0},
    editorOffset: {x: 0, y: 0},
    viewport: {scrollX: 0, scrollY: 0, zoom: 1},
  };
  const valid = {
    anchors: [anchor],
    horizontalDisplacement: 1,
    verticalDisplacement: 1,
    tolerance,
  };
  for (const anchors of [[], Array.from({length: 33}, () => anchor), null]) {
    assert.throws(() => measureViewportPrecision({...valid, anchors}), RangeError);
  }
  for (const displacement of [0, NaN, Infinity, -Infinity, '1']) {
    assert.throws(() => measureViewportPrecision({
      ...valid,
      horizontalDisplacement: displacement,
    }), RangeError);
  }
  for (const invalidTolerance of [
    null,
    {horizontal: -1, vertical: 0},
    {horizontal: 0, vertical: NaN},
    {horizontal: Infinity, vertical: 0},
  ]) {
    assert.throws(() => measureViewportPrecision({...valid, tolerance: invalidTolerance}), RangeError);
  }
  assert.throws(() => measureViewportPrecision({
    ...valid,
    anchors: [{...anchor, clientAnchor: {x: Number.MAX_VALUE, y: 0}}],
    horizontalDisplacement: Number.MAX_VALUE,
  }), RangeError);
});
