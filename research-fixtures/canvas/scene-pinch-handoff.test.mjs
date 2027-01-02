import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createScenePinchHandoff} from './scene-pinch-handoff.mjs';

const startCamera = {scrollX: -40, scrollY: 15, zoom: 1.25};
const editorOffset = {x: 30, y: 20};
const scene = [{id: 'shape-a', x: 100, y: 80}, {id: 'deleted-b', deleted: true}];

const contact = (id, x, y) => ({id, x, y});
const midpoint = (a, b) => ({x: (a.x + b.x) / 2, y: (a.y + b.y) / 2});
const sceneAt = (camera, client) => ({
  x: (client.x - editorOffset.x) / camera.zoom - camera.scrollX,
  y: (client.y - editorOffset.y) / camera.zoom - camera.scrollY,
});
const near = (actual, expected, tolerance = 1e-9) => assert.ok(Math.abs(actual - expected) <= tolerance,
  `${actual} differs from ${expected}`);
const assertFiniteCamera = camera => {
  for (const value of Object.values(camera)) assert.equal(Number.isFinite(value), true);
  assert.ok(camera.zoom > 0);
};

test('tracks contacts by identity across reordered arrays and rebases the survivor after pinch', () => {
  const gesture = createScenePinchHandoff({camera: startCamera, editorOffset});
  gesture.update([contact('first', 100, 100)]);
  const originalAnchor = sceneAt(gesture.camera, {x: 100, y: 100});
  gesture.update([contact('first', 100, 100), contact('second', 180, 100)]);
  const pinnedAnchor = sceneAt(gesture.camera, {x: 140, y: 100});
  gesture.update([contact('second', 220, 100), contact('first', 80, 100)]);
  assertFiniteCamera(gesture.camera);
  near(gesture.camera.zoom, startCamera.zoom * (140 / 80));
  near(sceneAt(gesture.camera, {x: 150, y: 100}).x, pinnedAnchor.x);
  near(sceneAt(gesture.camera, {x: 150, y: 100}).y, pinnedAnchor.y);
  assert.notEqual(pinnedAnchor.x, originalAnchor.x);

  gesture.update([contact('second', 220, 100)]);
  const survivorAnchor = sceneAt(gesture.camera, {x: 220, y: 100});
  gesture.update([contact('second', 245, 112)]);
  near(sceneAt(gesture.camera, {x: 245, y: 112}).x, survivorAnchor.x);
  near(sceneAt(gesture.camera, {x: 245, y: 112}).y, survivorAnchor.y);
  assertFiniteCamera(gesture.camera);
});

test('preserves a stationary midpoint while zooming and handles translation with zoom together', () => {
  const gesture = createScenePinchHandoff({camera: startCamera, editorOffset});
  const left = contact('left', 100, 100);
  const right = contact('right', 200, 100);
  gesture.update([left]);
  gesture.update([left, right]);
  const anchor = sceneAt(gesture.camera, midpoint(left, right));
  gesture.update([contact('right', 225, 100), contact('left', 75, 100)]);
  assert.equal(gesture.camera.zoom, startCamera.zoom * 1.5);
  near(sceneAt(gesture.camera, {x: 150, y: 100}).x, anchor.x);
  near(sceneAt(gesture.camera, {x: 150, y: 100}).y, anchor.y);

  gesture.update([contact('left', 95, 120), contact('right', 275, 120)]);
  near(gesture.camera.zoom, startCamera.zoom * 1.8);
  near(sceneAt(gesture.camera, {x: 185, y: 120}).x, anchor.x);
  near(sceneAt(gesture.camera, {x: 185, y: 120}).y, anchor.y);
  assertFiniteCamera(gesture.camera);
});

test('coincident contacts keep a finite camera and rebase when separation becomes measurable', () => {
  const gesture = createScenePinchHandoff({camera: startCamera, editorOffset});
  gesture.update([contact('one', 130, 90)]);
  gesture.update([contact('one', 130, 90), contact('two', 130, 90)]);
  assertFiniteCamera(gesture.camera);
  const before = structuredClone(gesture.camera);
  gesture.update([contact('two', 140, 90), contact('one', 120, 90)]);
  assert.deepEqual(gesture.camera, before);
  gesture.update([contact('two', 150, 90), contact('one', 110, 90)]);
  assert.equal(gesture.camera.zoom, before.zoom * 2);
  assertFiniteCamera(gesture.camera);
});

test('ignores a third contact, cancellation clears capture, and a later gesture starts fresh', () => {
  const gesture = createScenePinchHandoff({camera: startCamera, editorOffset});
  gesture.update([contact('a', 100, 100)]);
  gesture.update([contact('a', 100, 100), contact('b', 200, 100)]);
  gesture.update([contact('c', 500, 500), contact('b', 240, 100), contact('a', 60, 100)]);
  assert.equal(gesture.camera.zoom, startCamera.zoom * 1.8);
  const retained = structuredClone(gesture.camera);
  gesture.cancel();
  assert.deepEqual(gesture.camera, retained);
  gesture.update([contact('c', 500, 500)]);
  const anchor = sceneAt(gesture.camera, {x: 500, y: 500});
  gesture.update([contact('c', 520, 490)]);
  near(sceneAt(gesture.camera, {x: 520, y: 490}).x, anchor.x);
  near(sceneAt(gesture.camera, {x: 520, y: 490}).y, anchor.y);
  assertFiniteCamera(gesture.camera);
});

test('loss of both captured contacts ends the gesture and the next contact begins a new one', () => {
  const gesture = createScenePinchHandoff({camera: startCamera, editorOffset});
  gesture.update([contact('a', 90, 90)]);
  gesture.update([contact('a', 90, 90), contact('b', 190, 90)]);
  gesture.update([]);
  gesture.update([contact('new', 300, 140)]);
  const anchor = sceneAt(gesture.camera, {x: 300, y: 140});
  gesture.update([contact('new', 320, 160)]);
  near(sceneAt(gesture.camera, {x: 320, y: 160}).x, anchor.x);
  near(sceneAt(gesture.camera, {x: 320, y: 160}).y, anchor.y);
});

test('invalid updates leave camera and gesture state unchanged; scene input remains untouched', () => {
  const gesture = createScenePinchHandoff({camera: startCamera, editorOffset});
  const beforeScene = structuredClone(scene);
  gesture.update([contact('a', 90, 90)]);
  const beforeCamera = structuredClone(gesture.camera);
  for (const invalid of [
    [contact('a', NaN, 90)],
    [contact('a', 90, Infinity)],
    [contact('a', 90, 90), contact('a', 100, 100)],
    [{id: '', x: 1, y: 2}],
    null,
  ]) assert.throws(() => gesture.update(invalid), TypeError);
  assert.deepEqual(gesture.camera, beforeCamera);
  gesture.update([contact('a', 95, 100)]);
  assertFiniteCamera(gesture.camera);
  assert.deepEqual(scene, beforeScene);
});
