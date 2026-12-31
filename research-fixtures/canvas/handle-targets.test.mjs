import assert from 'node:assert/strict';
import test from 'node:test';
import {hitTestTransformHandle} from './handle-targets.mjs';

const handles = ['nw', 'ne', 'se', 'sw', 'n', 'e', 's', 'w'];

function input(overrides = {}) {
  return {
    box: {x: 100, y: 80, width: 80, height: 40},
    rotation: 0,
    editorOffset: {x: 20, y: 10},
    viewport: {scrollX: 5, scrollY: -3, zoom: 1},
    pointer: {x: 125, y: 87},
    enabledHandles: handles,
    usableViewport: {x: 20, y: 10, width: 500, height: 400},
    targetSizeCss: 20,
    ...overrides,
  };
}

test('maps corners and side midpoints with editor translation and viewport zoom', () => {
  for (const [handle, pointer] of [
    ['nw', {x: 125, y: 87}], ['ne', {x: 210, y: 87}],
    ['se', {x: 210, y: 127}], ['sw', {x: 125, y: 127}],
    ['n', {x: 165, y: 87}], ['e', {x: 205, y: 107}],
    ['s', {x: 165, y: 127}], ['w', {x: 125, y: 107}],
  ]) assert.equal(hitTestTransformHandle(input({pointer, enabledHandles: [handle]})), handle);
  assert.equal(hitTestTransformHandle(input({
    viewport: {scrollX: 5, scrollY: -3, zoom: 2},
    pointer: {x: 310, y: 164},
  })), 'n');
  assert.equal(hitTestTransformHandle(input({
    pointer: {x: 165, y: 127},
  })), 's');
});

test('rotates handle anchors around the rectangle center', () => {
  assert.equal(hitTestTransformHandle(input({
    rotation: Math.PI / 2,
    pointer: {x: 185, y: 67},
  })), 'nw');
  assert.equal(hitTestTransformHandle(input({
    rotation: Math.PI / 2,
    pointer: {x: 185, y: 147},
  })), 'ne');
});

test('keeps target diameter in CSS pixels at different zooms', () => {
  const base = {box: {x: 10, y: 0, width: 100, height: 60}, rotation: 0,
    editorOffset: {x: 0, y: 0}, viewport: {scrollX: 0, scrollY: 0, zoom: 1},
    enabledHandles: ['nw'], usableViewport: {x: -50, y: -50, width: 300, height: 200},
    targetSizeCss: 20};
  assert.equal(hitTestTransformHandle({...base, pointer: {x: 19, y: 0}}), 'nw');
  assert.equal(hitTestTransformHandle({...base, pointer: {x: 20, y: 0}}), 'nw');
  assert.equal(hitTestTransformHandle({...base, pointer: {x: 20.01, y: 0}}), null);
  assert.equal(hitTestTransformHandle({...base,
    viewport: {scrollX: 0, scrollY: 0, zoom: 4}, pointer: {x: 50, y: 0}}), 'nw');
  assert.equal(hitTestTransformHandle({...base,
    viewport: {scrollX: 0, scrollY: 0, zoom: 0.25}, pointer: {x: 12.5, y: 0}}), 'nw');
});

test('supports small and degenerate rectangles with stable overlap resolution', () => {
  const small = input({box: {x: 0, y: 0, width: 4, height: 2}, editorOffset: {x: 0, y: 0},
    viewport: {scrollX: 0, scrollY: 0, zoom: 1}, usableViewport: {x: -50, y: -50, width: 100, height: 100},
    pointer: {x: 2, y: 1}});
  assert.equal(hitTestTransformHandle(small), 'n');
  const pointBox = {...small, box: {x: 3, y: 4, width: 0, height: 0}, pointer: {x: 3, y: 4}};
  assert.equal(hitTestTransformHandle(pointBox), 'nw');
  assert.equal(hitTestTransformHandle({...pointBox, enabledHandles: ['w', 'n']}), 'n');
});

test('chooses nearest overlapping target, then uses documented handle order on ties', () => {
  const overlap = input({box: {x: 0, y: 0, width: 10, height: 0}, editorOffset: {x: 0, y: 0},
    viewport: {scrollX: 0, scrollY: 0, zoom: 1}, pointer: {x: 5, y: 0},
    usableViewport: {x: -20, y: -20, width: 50, height: 50}, targetSizeCss: 20,
    enabledHandles: ['e', 'n', 'w', 's']});
  assert.equal(hitTestTransformHandle(overlap), 'n');
  assert.equal(hitTestTransformHandle({...overlap, pointer: {x: 9, y: 0}}), 'e');
});

test('clipping and disabled handles prevent hidden targets from winning', () => {
  const base = input({pointer: {x: 125, y: 87}, enabledHandles: ['nw'],
    usableViewport: {x: 120, y: 80, width: 100, height: 100}});
  assert.equal(hitTestTransformHandle(base), 'nw');
  assert.equal(hitTestTransformHandle({...base, pointer: {x: 119.99, y: 87}}), null);
  assert.equal(hitTestTransformHandle({...base, enabledHandles: ['ne']}), null);
});

test('includes the exact target boundary and rejects points just outside', () => {
  const boundary = input({box: {x: 0, y: 0, width: 0, height: 0}, editorOffset: {x: 0, y: 0},
    viewport: {scrollX: 0, scrollY: 0, zoom: 1}, enabledHandles: ['nw'],
    usableViewport: {x: -20, y: -20, width: 40, height: 40}, targetSizeCss: 10,
    pointer: {x: 3, y: 4}});
  assert.equal(hitTestTransformHandle(boundary), 'nw');
  assert.equal(hitTestTransformHandle({...boundary, pointer: {x: 3, y: 4.000001}}), null);
});

test('rejects malformed geometry, viewport, target size, and nonfinite inputs', () => {
  const valid = input();
  for (const bad of [NaN, Infinity, -Infinity]) {
    for (const overrides of [
      {pointer: {x: bad, y: 0}},
      {editorOffset: {x: 0, y: bad}},
      {box: {x: bad, y: 0, width: 1, height: 1}},
      {rotation: bad},
      {viewport: {scrollX: 0, scrollY: 0, zoom: bad}},
      {usableViewport: {x: 0, y: 0, width: bad, height: 10}},
      {targetSizeCss: bad},
    ]) assert.throws(() => hitTestTransformHandle({...valid, ...overrides}), RangeError);
  }
  for (const overrides of [
    {box: {x: 0, y: 0, width: -1, height: 1}},
    {viewport: {scrollX: 0, scrollY: 0, zoom: 0}},
    {targetSizeCss: 0},
    {enabledHandles: ['forged']},
    {enabledHandles: null},
  ]) assert.throws(() => hitTestTransformHandle({...valid, ...overrides}), RangeError);
});
