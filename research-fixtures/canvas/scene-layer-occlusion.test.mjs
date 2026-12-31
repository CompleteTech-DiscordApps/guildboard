import assert from 'node:assert/strict';
import test from 'node:test';
import {measureSceneLayerOcclusion} from './scene-layer-occlusion.mjs';

const rect = (id, index, x, y, width, height, fields = {}) => ({
  id, index, x, y, width, height, angle: 0, opacity: 100, isDeleted: false, ...fields,
});
const viewport = {x: 0, y: 0, width: 10, height: 10};
const statuses = (scene, view = viewport) => measureSceneLayerOcclusion(scene, view)
  .map(({id, status}) => [id, status]);

test('classifies clipped, offscreen, partially visible and fully obscured rectangles', () => {
  const scene = [
    rect('clipped', 'a0', -5, 0, 10, 10),
    rect('partial', 'a1', 2, 0, 8, 10),
    rect('cover', 'a2', 5, 0, 5, 10),
    rect('off', 'a3', 20, 0, 2, 2),
    rect('covered', 'a4', 5, 0, 5, 10),
  ];
  assert.deepEqual(statuses(scene), [
    ['clipped', 'partially-visible'], ['partial', 'partially-visible'],
    ['cover', 'fully-obscured'], ['off', 'offscreen'], ['covered', 'fully-visible'],
  ]);
  assert.deepEqual(measureSceneLayerOcclusion(scene, viewport)[0], {
    id: 'clipped', status: 'partially-visible', clippedArea: 50, visibleArea: 20,
  });
});

test('subtracts the union of overlapping higher rectangles only once', () => {
  const scene = [
    rect('base', 'a0', 0, 0, 10, 10),
    rect('left', 'a1', 0, 0, 6, 10),
    rect('overlap', 'a2', 4, 0, 6, 10),
  ];
  assert.deepEqual(measureSceneLayerOcclusion(scene)[0], {
    id: 'base', status: 'fully-obscured', clippedArea: 100, visibleArea: 0,
  });
  const partial = [scene[0], rect('left', 'a1', 0, 0, 6, 10), rect('top', 'a2', 4, 0, 2, 10)];
  assert.deepEqual(measureSceneLayerOcclusion(partial)[0], {
    id: 'base', status: 'partially-visible', clippedArea: 100, visibleArea: 40,
  });
});

test('edge contact has zero covered area; equal indices use ID order', () => {
  const scene = [rect('a', 'a0', 0, 0, 5, 10), rect('b', 'a0', 5, 0, 5, 10)];
  assert.deepEqual(measureSceneLayerOcclusion(scene).map(({id, visibleArea}) => [id, visibleArea]), [
    ['a', 50], ['b', 50],
  ]);
});

test('tombstones are reported and never occlude live elements', () => {
  const scene = [rect('live', 'a0', 0, 0, 5, 5), rect('dead', 'a1', 0, 0, 10, 10, {isDeleted: true})];
  assert.deepEqual(statuses(scene), [['live', 'fully-visible'], ['dead', 'deleted']]);
});

test('rotation and transparency are reported as unsupported', () => {
  const scene = [
    rect('rotated', 'a0', 0, 0, 5, 5, {angle: 0.1}),
    rect('clear', 'a1', 0, 0, 5, 5, {opacity: 50}),
    rect('both', 'a2', 0, 0, 5, 5, {angle: 1, opacity: 0}),
  ];
  assert.deepEqual(measureSceneLayerOcclusion(scene).map(({id, status, unsupported}) => [id, status, unsupported]), [
    ['rotated', 'unsupported', ['rotation']],
    ['clear', 'unsupported', ['transparency']],
    ['both', 'unsupported', ['rotation', 'transparency']],
  ]);
});

test('results do not depend on shuffled scene input', () => {
  const scene = [rect('lower', 'a0', 0, 0, 10, 10), rect('middle', 'a1', 2, 2, 6, 6), rect('top', 'a2', 4, 4, 2, 2)];
  assert.deepEqual(measureSceneLayerOcclusion([...scene].reverse()), measureSceneLayerOcclusion(scene));
});

test('matches an independent integer pixel grid across tiny scenes', () => {
  const scenes = [
    [rect('a', 'a0', -1, 0, 3, 2), rect('b', 'a1', 1, 1, 2, 2)],
    [rect('a', 'a1', 0, 0, 2, 2), rect('b', 'a0', 1, 0, 2, 2), rect('c', 'a2', 0, 1, 1, 2)],
    [rect('a', 'a0', 0, 0, 3, 3), rect('b', 'a1', 0, 0, 1, 3), rect('c', 'a2', 1, 1, 2, 2)],
  ];
  for (const scene of scenes) {
    const ordered = [...scene].sort((a, b) => a.index.localeCompare(b.index) || a.id.localeCompare(b.id));
    const expected = new Map();
    for (let i = 0; i < ordered.length; i++) {
      const target = ordered[i];
      let visibleArea = 0;
      for (let y = 0; y < 3; y++) for (let x = 0; x < 3; x++) {
        const inside = x >= target.x && x < target.x + target.width && y >= target.y && y < target.y + target.height;
        const covered = ordered.slice(i + 1).some((upper) => !upper.isDeleted && x >= upper.x &&
          x < upper.x + upper.width && y >= upper.y && y < upper.y + upper.height);
        if (inside && !covered) visibleArea++;
      }
      expected.set(target.id, visibleArea);
    }
    assert.deepEqual(measureSceneLayerOcclusion(scene).map(({id, visibleArea}) => [id, visibleArea]),
      [...expected]);
  }
});

test('rejects malformed and over-limit scenes and viewports', () => {
  assert.throws(() => measureSceneLayerOcclusion(null, viewport), RangeError);
  assert.throws(() => measureSceneLayerOcclusion([rect('a', 'a0', 0, 0, 1, 1, {width: Infinity})], viewport), TypeError);
  assert.throws(() => measureSceneLayerOcclusion([rect('a', 'a0', 0, 0, 1, 1), rect('a', 'a1', 1, 1, 1, 1)], viewport), /unique/);
  assert.throws(() => measureSceneLayerOcclusion([], {...viewport, width: 0}), RangeError);
  assert.throws(() => measureSceneLayerOcclusion(Array(257).fill(rect('a', 'a0', 0, 0, 1, 1)), viewport), RangeError);
});
