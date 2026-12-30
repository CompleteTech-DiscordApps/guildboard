import assert from 'node:assert/strict';
import test from 'node:test';
import {createVisibleWorkset} from './visible-workset.mjs';

const viewport = {x: 0, y: 0, width: 100, height: 100};
const rect = (id, x, y, width = 10, height = 10, extra = {}) =>
  ({id, type: 'rectangle', x, y, width, height, isDeleted: false, ...extra});

test('keeps input ordering and matches inclusive viewport edges with stroke padding', () => {
  const elements = [rect('far', 112, 40), rect('edge', 101, 40, 10, 10, {strokeWidth: 4}),
    rect('inside', 20, 20), rect('deleted', 30, 30, 10, 10, {isDeleted: true})];
  const result = createVisibleWorkset(elements).query(viewport);
  assert.deepEqual(result.ids, ['edge', 'inside']);
  assert.equal(result.elementCount, 4);
  assert.equal(result.liveCount, 3);
  assert.equal(result.visibleCount, 2);
  assert.equal(result.candidateCount, 2);
});

test('uses rotated extents and point paths with stroke padding', () => {
  const rotated = rect('rotated', 101, 45, 20, 20, {angle: Math.PI / 4});
  const path = {id: 'path', type: 'freedraw', x: 108, y: 25, points: [[-12, 0], [0, 0]], strokeWidth: 4};
  const outside = {id: 'outside', type: 'freedraw', x: 130, y: 30, points: [[0, 0], [10, 10]]};
  const result = createVisibleWorkset([rotated, path, outside]).query(viewport);
  assert.deepEqual(result.ids, ['rotated', 'path']);
});

test('keeps rotated and non-finite-angle point paths as uncertain candidates', () => {
  const rotated = {id: 'rotated-path', type: 'line', x: 0, y: 0, width: 100, height: 0,
    angle: Math.PI / 2, points: [[0, 0], [100, 0]], strokeWidth: 2};
  const invalidAngle = {id: 'invalid-angle-path', type: 'arrow', x: 500, y: 500,
    angle: Number.NaN, points: [[0, 0], [10, 0]]};
  const result = createVisibleWorkset([rotated, invalidAngle]).query({x: 40, y: 20, width: 20, height: 20});
  assert.deepEqual(result.ids, ['rotated-path', 'invalid-angle-path']);
  assert.equal(result.uncertainCount, 2);
});

test('keeps uncertain live geometry and skips deleted elements', () => {
  const result = createVisibleWorkset([
    rect('uncertain', Number.NaN, 0),
    rect('negative', 20, 20, -1, 5),
    rect('deleted-uncertain', Number.NaN, 0, 1, 1, {isDeleted: true}),
  ]).query(viewport);
  assert.deepEqual(result.ids, ['uncertain', 'negative']);
  assert.equal(result.uncertainCount, 2);
});

test('adds live bound labels and containers for visible related elements', () => {
  const elements = [
    rect('label', 500, 500, 40, 20, {containerId: 'box'}),
    rect('box', 20, 20, 30, 30, {boundElements: [{id: 'label', type: 'text'}]}),
    rect('orphan', 700, 700),
    rect('removed-label', 500, 500, 5, 5, {isDeleted: true}),
  ];
  const result = createVisibleWorkset(elements).query(viewport);
  assert.deepEqual(result.ids, ['label', 'box']);
  assert.equal(result.visibleCount, 1);
  assert.equal(result.relatedCount, 1);
});

test('bounds retained grid membership for giant objects and falls back for huge queries', () => {
  const giant = rect('giant', -1e9, -1e9, 2e9, 2e9);
  const small = rect('small', 20, 20);
  const workset = createVisibleWorkset([giant, small], {cellSize: 10, maxCellsPerElement: 4, maxQueryCells: 8});
  const result = workset.query(viewport);
  assert.deepEqual(result.ids, ['giant', 'small']);
  assert.equal(result.overflowCount, 1);
  assert.ok(result.indexCellCount <= 4);
  assert.equal(workset.query({x: -1e6, y: -1e6, width: 2e6, height: 2e6}).ids.length, 2);
});

test('updates changed and removed elements without stale candidates', () => {
  const workset = createVisibleWorkset([rect('move', 10, 10), rect('remove', 20, 20)]);
  assert.deepEqual(workset.query(viewport).ids, ['move', 'remove']);
  workset.update({upsert: [rect('move', 500, 500), rect('add', 30, 30)], removeIds: ['remove']});
  assert.deepEqual(workset.query(viewport).ids, ['add']);
  assert.deepEqual(workset.query({x: 490, y: 490, width: 30, height: 30}).ids, ['move']);
});

function exhaustive(elements, view) {
  const visible = new Set();
  for (const element of elements) {
    if (!element.isDeleted && overlaps(referenceBounds(element), view)) visible.add(element.id);
  }
  for (const element of elements) {
    if (visible.has(element.id)) {
      if (element.containerId) visible.add(element.containerId);
      for (const bound of element.boundElements ?? []) visible.add(bound.id);
    }
  }
  return elements.filter(element => !element.isDeleted && visible.has(element.id)).map(element => element.id);
}

function referenceBounds(element) {
  const x = element.x;
  const y = element.y;
  const stroke = (element.strokeWidth ?? 0) / 2;
  let points;
  if (Array.isArray(element.points)) {
    points = element.points.map(point => Array.isArray(point) ? {x: x + point[0], y: y + point[1]} :
      ({x: x + point.x, y: y + point.y}));
  } else {
    const w = element.width;
    const h = element.height;
    const angle = element.angle ?? 0;
    const cx = x + w / 2;
    const cy = y + h / 2;
    points = [[x, y], [x + w, y], [x, y + h], [x + w, y + h]].map(([px, py]) => {
      const dx = px - cx;
      const dy = py - cy;
      return {x: cx + dx * Math.cos(angle) - dy * Math.sin(angle), y: cy + dx * Math.sin(angle) + dy * Math.cos(angle)};
    });
  }
  return {minX: Math.min(...points.map(point => point.x)) - stroke,
    minY: Math.min(...points.map(point => point.y)) - stroke,
    maxX: Math.max(...points.map(point => point.x)) + stroke,
    maxY: Math.max(...points.map(point => point.y)) + stroke};
}

function overlaps(a, b) {
  return a.minX <= b.x + b.width && a.maxX >= b.x && a.minY <= b.y + b.height && a.maxY >= b.y;
}

test('matches an independent exhaustive reference across deterministic sparse and dense scenes', () => {
  let seed = 0x5317;
  const random = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 0x100000000);
  for (const density of [0.12, 0.88]) {
    const elements = Array.from({length: 180}, (_, index) => {
      const x = Math.floor(random() * (density < 0.5 ? 3000 : 160));
      const y = Math.floor(random() * (density < 0.5 ? 3000 : 160));
      const extra = index % 7 === 0 ? {angle: random() * Math.PI * 2, strokeWidth: 3} : {};
      return rect(`e${index}`, x, y, 5 + Math.floor(random() * 80), 5 + Math.floor(random() * 80), extra);
    });
    elements.push(rect(`giant-${density}`, -6000, -6000, 12000, 12000));
    const workset = createVisibleWorkset(elements, {cellSize: 64, maxCellsPerElement: 36});
    for (let query = 0; query < 40; query++) {
      const view = {x: Math.floor(random() * 3000), y: Math.floor(random() * 3000), width: 180, height: 120};
      assert.deepEqual(workset.query(view).ids, exhaustive(elements, view));
    }
  }
});
