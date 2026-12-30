import assert from 'node:assert/strict';
import test from 'node:test';
import {generateRectangleScene, MAX_SCENE_ELEMENTS} from './scene-render-workload.mjs';

function measured(elements) {
  const live = elements.filter((element) => !element.isDeleted);
  const deleted = elements.filter((element) => element.isDeleted);
  const extent = (group) => group.length === 0 ? null : {
    minX: Math.min(...group.map(({x}) => x)),
    minY: Math.min(...group.map(({y}) => y)),
    maxX: Math.max(...group.map(({x, width}) => x + width)),
    maxY: Math.max(...group.map(({y, height}) => y + height)),
  };
  return {liveCount: live.length, deletedCount: deleted.length,
    liveExtent: extent(live), deletedExtent: extent(deleted),
    allExtent: extent(elements)};
}

test('one-row scenes have stable unique IDs and independently checkable geometry', () => {
  const scene = generateRectangleScene({rows: 1, columns: 4, spacing: 15, tombstoneCadence: 2});
  assert.deepEqual(scene.elements.map(({id}) => id), ['workload-r0-c0', 'workload-r0-c1', 'workload-r0-c2', 'workload-r0-c3']);
  assert.equal(new Set(scene.elements.map(({id}) => id)).size, scene.elements.length);
  assert.deepEqual(scene.elements.map(({x, y, width, height, isDeleted}) => ({x, y, width, height, isDeleted})), [
    {x: 0, y: 0, width: 10, height: 10, isDeleted: false},
    {x: 15, y: 0, width: 10, height: 10, isDeleted: true},
    {x: 30, y: 0, width: 10, height: 10, isDeleted: false},
    {x: 45, y: 0, width: 10, height: 10, isDeleted: true},
  ]);
  assert.deepEqual(scene.expected, measured(scene.elements));
});

test('cadence one makes an entirely deleted scene with null live extent', () => {
  const scene = generateRectangleScene({rows: 2, columns: 3, spacing: 12, tombstoneCadence: 1});
  assert.deepEqual(scene.expected, {
    liveCount: 0, deletedCount: 6, liveExtent: null,
    deletedExtent: {minX: 0, minY: 0, maxX: 34, maxY: 22},
    allExtent: {minX: 0, minY: 0, maxX: 34, maxY: 22},
  });
});

test('each call owns new mutable output after caller mutation', () => {
  const options = {rows: 2, columns: 2, spacing: 20, tombstoneCadence: 0};
  const first = generateRectangleScene(options);
  first.elements[0].id = 'caller-change';
  first.elements[0].x = 900;
  first.elements.pop();
  first.expected.liveCount = 500;
  const second = generateRectangleScene(options);
  assert.equal(second.elements.length, 4);
  assert.equal(second.elements[0].id, 'workload-r0-c0');
  assert.equal(second.elements[0].x, 0);
  assert.equal(second.expected.liveCount, 4);
});

test('zero cadence leaves every rectangle live and cadence beyond total deletes none', () => {
  for (const tombstoneCadence of [0, 9]) {
    const scene = generateRectangleScene({rows: 2, columns: 4, spacing: 11, tombstoneCadence});
    assert.equal(scene.expected.liveCount, 8);
    assert.equal(scene.expected.deletedCount, 0);
    assert.equal(scene.expected.deletedExtent, null);
  }
});

test('invalid dimensions, spacing and cadence are rejected', () => {
  const valid = {rows: 1, columns: 1, spacing: 10, tombstoneCadence: 0};
  for (const options of [
    {...valid, rows: 0}, {...valid, rows: 1.5}, {...valid, rows: Number.MAX_SAFE_INTEGER},
    {...valid, columns: 0}, {...valid, columns: 1.2}, {...valid, spacing: 0},
    {...valid, spacing: -1}, {...valid, spacing: Infinity}, {...valid, tombstoneCadence: -1},
    {...valid, tombstoneCadence: 1.5}, {...valid, tombstoneCadence: Infinity},
  ]) assert.throws(() => generateRectangleScene(options), RangeError);
  assert.throws(() => generateRectangleScene(null), TypeError);
});

test('fixture safety ceiling is enforced before scene allocation', () => {
  assert.equal(MAX_SCENE_ELEMENTS, 100_000);
  assert.throws(() => generateRectangleScene({rows: 1000, columns: 101, spacing: 10, tombstoneCadence: 0}), RangeError);
  const edge = generateRectangleScene({rows: 1, columns: MAX_SCENE_ELEMENTS, spacing: 10, tombstoneCadence: 0});
  assert.equal(edge.elements.length, MAX_SCENE_ELEMENTS);
  assert.equal(edge.expected.liveCount, MAX_SCENE_ELEMENTS);
});
