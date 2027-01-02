import assert from 'node:assert/strict';
import test from 'node:test';
import { splitScenePath } from './scene-path-split.mjs';

const tolerance = (scale) => 1e-9 * Math.max(1, scale);

function worldPoints(element) {
  const cosine = Math.cos(element.angle ?? 0);
  const sine = Math.sin(element.angle ?? 0);
  return element.points.map(({x, y}) => ({
    x: element.x + cosine * x - sine * y,
    y: element.y + sine * x + cosine * y,
  }));
}

function distance(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function length(points) {
  return points.slice(1).reduce((sum, point, index) => sum + distance(points[index], point), 0);
}

function assertPoint(actual, expected, scale = 1) {
  assert.ok(distance(actual, expected) <= tolerance(scale), `${JSON.stringify(actual)} differs from ${JSON.stringify(expected)}`);
}

function assertReconstructs(element, result, segmentIndex, fraction) {
  assert.equal(result.supported, true);
  const [left, right] = result.fragments;
  const source = worldPoints(element);
  const leftWorld = worldPoints(left);
  const rightWorld = worldPoints(right);
  const joined = [...leftWorld, ...rightWorld.slice(1)];
  const seam = {
    x: source[segmentIndex].x + (source[segmentIndex + 1].x - source[segmentIndex].x) * fraction,
    y: source[segmentIndex].y + (source[segmentIndex + 1].y - source[segmentIndex].y) * fraction,
  };
  const expected = [...source.slice(0, segmentIndex + 1), seam, ...source.slice(segmentIndex + 1)];
  if (fraction === 0) expected.splice(segmentIndex + 1, 1);
  if (fraction === 1) expected.splice(segmentIndex + 1, 1);
  assert.equal(joined.length, expected.length);
  for (let index = 0; index < expected.length; index++) assertPoint(joined[index], expected[index], length(source));
  const sourceLength = length(source);
  const fragmentsLength = length(leftWorld) + length(rightWorld);
  assert.ok(Math.abs(fragmentsLength - sourceLength) <= tolerance(sourceLength));
  assert.ok(Math.abs(result.originalLength - sourceLength) <= tolerance(sourceLength));
  assert.ok(Math.abs(result.fragmentLength - fragmentsLength) <= tolerance(sourceLength));
}

test('an exact internal vertex is the shared seam and reconstruction preserves trace and length', () => {
  const element = {type: 'line', x: 10, y: -4, width: 8, height: 3, angle: 0,
    points: [{x: 0, y: 0}, {x: 3, y: 0}, {x: 3, y: 4}, {x: 8, y: 3}],
    startArrowhead: 'dot', endArrowhead: 'triangle'};
  const result = splitScenePath(element, 1, 1);
  assertReconstructs(element, result, 1, 1);
  assertPoint(result.seam, worldPoints(element)[2]);
  assert.equal(result.fragments[0].startArrowhead, 'dot');
  assert.equal(result.fragments[0].endArrowhead, null);
  assert.equal(result.fragments[1].startArrowhead, null);
  assert.equal(result.fragments[1].endArrowhead, 'triangle');
});

test('duplicate vertices and vertical segments split without losing original vertices', () => {
  const element = {type: 'line', x: 2, y: 7, width: 0, height: 9, points: [
    {x: 0, y: 0}, {x: 0, y: 0}, {x: 0, y: 5}, {x: 0, y: 9},
  ]};
  const result = splitScenePath(element, 1, 0.4);
  assertReconstructs(element, result, 1, 0.4);
  assertPoint(result.seam, {x: 2, y: 9});
});

test('rotated arrows keep world vertices and only their original outer decorations', () => {
  const element = {id: 'canonical-source', type: 'arrow', x: -12, y: 5, width: 7, height: 4, angle: Math.PI / 3,
    points: [{x: 0, y: 0}, {x: 2, y: 1}, {x: 7, y: 4}],
    startArrowhead: 'bar', endArrowhead: 'triangle', startBinding: null, endBinding: null};
  const result = splitScenePath(element, 0, 0.25);
  assertReconstructs(element, result, 0, 0.25);
  assert.equal(result.fragments[0].startArrowhead, 'bar');
  assert.equal(result.fragments[0].endArrowhead, null);
  assert.equal(result.fragments[1].startArrowhead, null);
  assert.equal(result.fragments[1].endArrowhead, 'triangle');
  for (const fragment of result.fragments) {
    assert.equal(fragment.angle, element.angle);
    assert.equal(Object.hasOwn(fragment, 'id'), false);
  }
});

test('invalid final segment, bindings, degenerate fragments, and point budgets return no pair', () => {
  const element = {type: 'line', x: 0, y: 0, width: 3, height: 0,
    points: [{x: 0, y: 0}, {x: 3, y: 0}], startBinding: null, endBinding: null};
  for (const result of [
    splitScenePath(element, 1, 0.5),
    splitScenePath({...element, endBinding: {elementId: 'bound'}}, 0, 0.5),
    splitScenePath({...element, points: [{x: 0, y: 0}, {x: 0, y: 0}]}, 0, 0.5),
    splitScenePath(element, 0, 0),
    splitScenePath(element, 0, 0.5, {maxPoints: 2}),
  ]) {
    assert.equal(result.supported, false);
    assert.equal(Object.hasOwn(result, 'fragments'), false);
  }
});
