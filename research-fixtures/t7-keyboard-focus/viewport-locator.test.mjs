import assert from 'node:assert/strict';
import {test} from 'node:test';
import {describeViewportLocation} from './viewport-locator.mjs';

const base = {
  observation: {
    clientAnchor: {x: 0, y: 0},
    editorOffset: {x: 0, y: 0},
    viewport: {scrollX: 0, scrollY: 0, zoom: 1},
  },
  clientRect: {left: 0, top: 0, right: 100, bottom: 100},
};

const describe = (objects, extra = {}) => describeViewportLocation({...base, objects, ...extra});

test('uses scenePointAtClientAnchor with zoom, negative scroll, and toolbar content inset', () => {
  const result = describeViewportLocation({
    observation: {
      clientAnchor: {x: 50, y: 50},
      editorOffset: {x: 10, y: 5},
      viewport: {scrollX: -10, scrollY: -5, zoom: 2},
    },
    clientRect: {left: 10, top: 5, right: 210, bottom: 105},
    contentInsets: {top: 25, right: 10},
    objects: [
      {bounds: {left: 10, top: 10, right: 15, bottom: 20}},
      {bounds: {left: 20, top: 20, right: 30, bottom: 30}},
    ],
  });
  assert.deepEqual(result, [
    'The object is clipped at the top edge.',
    'The object is fully visible.',
  ]);
});

test('describes diagonal offscreen direction and rounded distance in supplied units', () => {
  assert.deepEqual(describe([
    {id: 'private-object-key', bounds: {left: -8, top: -8, right: -1, bottom: -2}},
  ], {includeDistance: true, distanceUnit: 'units'}), [
    'The object is offscreen left and above, about 2 units away.',
  ]);
});

test('includes a point on the visible edge and reports an object crossing both horizontal sides', () => {
  assert.deepEqual(describe([
    {bounds: {left: 100, top: 100, right: 100, bottom: 100}},
    {bounds: {left: -5, top: 40, right: 105, bottom: 60}},
  ]), [
    'The object is fully visible.',
    'The object is clipped at the left and right edges.',
  ]);
});

test('distinguishes surrounding from fully visible and offscreen objects', () => {
  assert.deepEqual(describe([
    {bounds: {left: -1, top: -1, right: 101, bottom: 101}},
    {bounds: {left: 10, top: 10, right: 20, bottom: 20}},
    {bounds: {left: 101, top: 0, right: 110, bottom: 10}},
  ]), [
    'The object surrounds the visible canvas.',
    'The object is fully visible.',
    'The object is offscreen right.',
  ]);
});

test('excludes hidden items and does not disclose raw object keys', () => {
  const result = describe([
    {id: 'hidden-private-id', hidden: true},
    {id: 'visible-private-id', bounds: {left: 10, top: 10, right: 20, bottom: 20}},
  ]);
  assert.deepEqual(result, ['The object is fully visible.']);
  assert.equal(JSON.stringify(result).includes('private-id'), false);
});

test('withdrawn access clears all descriptions without reading objects', () => {
  assert.deepEqual(describeViewportLocation({
    access: 'withdrawn',
    objects: [{hidden: false, bounds: null}],
  }), []);
});

test('rejects invalid geometry and distance options', () => {
  assert.throws(() => describe([{bounds: {left: 2, top: 0, right: 1, bottom: 1}}]), RangeError);
  assert.throws(() => describe([], {includeDistance: true}), RangeError);
  assert.throws(() => describe([], {contentInsets: {top: -Infinity}}), RangeError);
  assert.throws(() => describe([], {access: 'unknown'}), RangeError);
});
