import assert from 'node:assert/strict';
import {test} from 'node:test';
import {projectOffscreenIndicators} from './canvas-offscreen-indicators.mjs';

const base = {
  observation: {
    clientAnchor: {x: 0, y: 0},
    editorOffset: {x: 0, y: 0},
    viewport: {scrollX: 0, scrollY: 0, zoom: 1},
  },
  clientRect: {left: 0, top: 0, right: 100, bottom: 100},
};
const bounds = (left, top, right = left + 5, bottom = top + 5) => ({left, top, right, bottom});
const project = (selections, extra = {}) => projectOffscreenIndicators({...base, selections, ...extra});

test('projects each offscreen edge with a stable text direction and boundary intersection', () => {
  const result = project([
    {bounds: bounds(-30, 47.5)}, {bounds: bounds(125, 47.5)},
    {bounds: bounds(47.5, -30)}, {bounds: bounds(47.5, 125)},
  ]);
  assert.deepEqual(result, [
    {direction: 'above', point: {x: 50, y: 0}, count: 1, text: 'above; 1 selected object'},
    {direction: 'right', point: {x: 100, y: 50}, count: 1, text: 'right; 1 selected object'},
    {direction: 'below', point: {x: 50, y: 100}, count: 1, text: 'below; 1 selected object'},
    {direction: 'left', point: {x: 0, y: 50}, count: 1, text: 'left; 1 selected object'},
  ]);
});

test('uses the usable center and resolves an exact corner intersection deterministically', () => {
  const result = project([{bounds: bounds(137.5, -37.5)}], {
    contentInsets: {top: 10, left: 20},
  });
  assert.deepEqual(result, [
    {direction: 'above-right', point: {x: 100, y: 10}, count: 1, text: 'above-right; 1 selected object'},
  ]);
});

test('omits visible and partly visible selections and ignores hidden elements', () => {
  const result = project([
    {bounds: bounds(10, 10)},
    {bounds: bounds(-5, 20, 10, 30)},
    {hidden: true},
    {bounds: bounds(120, 20)},
  ]);
  assert.deepEqual(result.map(({direction, count}) => ({direction, count})), [
    {direction: 'right', count: 1},
  ]);
});

test('handles negative scroll, fractional zoom, and toolbar insets in client coordinates', () => {
  const result = project([{bounds: bounds(-20, 0)}], {
    observation: {
      ...base.observation,
      editorOffset: {x: 5, y: 7},
      viewport: {scrollX: -10, scrollY: 4, zoom: 1.5},
    },
    contentInsets: {left: 10, right: 10, top: 20, bottom: 5},
  });
  assert.deepEqual(result, [
    {direction: 'above-left', point: {x: 10, y: 38.601}, count: 1, text: 'above-left; 1 selected object'},
  ]);
});

test('combines coincident indicators and returns a repeatable order', () => {
  const selections = [
    {bounds: bounds(147.5, -52.5)},
    {bounds: bounds(-20, 40)},
    {bounds: bounds(247.5, -152.5)},
  ];
  const first = project(selections);
  assert.deepEqual(first, project([...selections].reverse()));
  assert.deepEqual(first.map(({direction, point, count, text}) => ({direction, point, count, text})), [
    {direction: 'above-right', point: {x: 100, y: 0}, count: 2, text: 'above-right; 2 selected objects'},
    {direction: 'left', point: {x: 0, y: 44.444}, count: 1, text: 'left; 1 selected object'},
  ]);
});

test('returns no indicators when controls cover the full viewport', () => {
  assert.deepEqual(project([{bounds: bounds(-50, -50)}], {
    contentInsets: {left: 50, right: 50},
  }), []);
});

test('rejects malformed inputs without changing the supplied selections', () => {
  const selections = [{bounds: bounds(-20, 10)}];
  const before = structuredClone(selections);
  assert.throws(() => projectOffscreenIndicators({...base, selections: null}), RangeError);
  assert.throws(() => projectOffscreenIndicators({...base, selections, contentInsets: {left: -1}}), RangeError);
  assert.deepEqual(selections, before);
});
