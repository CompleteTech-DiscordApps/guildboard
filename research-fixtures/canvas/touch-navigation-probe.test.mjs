import {test} from 'node:test';
import assert from 'node:assert/strict';
import {checkObservations} from './touch-navigation-probe.mjs';

const element = {id: 'seed', isDeleted: false, x: 1};
const tombstone = {id: 'deleted', isDeleted: true, x: 2};
const scene = [element, tombstone];
const view = {scrollX: 0, scrollY: 0, zoom: 1};
const events = n => [{type: 'touchstart', trusted: true, touches: n},
  {type: 'touchmove', trusted: true, touches: n}, {type: 'touchend', trusted: true, touches: 0}];
const sample = () => ({viewer: {before: {elements: scene, viewport: view},
  after: {elements: scene, viewport: {...view, scrollX: 4}}, callbacks: [], events: events(2), overflow: false},
control: {before: {elements: scene, viewport: view}, after: {elements: [...scene, {id: 'draw', type: 'freedraw', isDeleted: false}], viewport: view},
  callbacks: [{elements: [...scene, {id: 'draw', type: 'freedraw', isDeleted: false}]}], events: events(1), overflow: false}});

test('reports movement and also permits an observed failed navigation', () => {
  const data = sample();
  assert.equal(checkObservations(data).viewportChanged, true);
  data.viewer.after.viewport = view;
  assert.equal(checkObservations(data).viewportChanged, false);
});
test('rejects changes to viewer scene, tombstone and callback scenes', () => {
  for (const change of [d => d.viewer.after.elements = [element],
    d => d.viewer.callbacks.push({elements: [element]}),
    d => d.control.after.elements = [element, {...tombstone, x: 3}, {id:'draw', type:'freedraw'}]]) {
    const data = sample(); change(data); assert.throws(() => checkObservations(data));
  }
});
test('requires detection-sensitive drawing and trusted touch input in both trials', () => {
  for (const change of [d => d.control.after.elements = scene,
    d => d.control.callbacks = [], d => d.control.events[1].trusted = false,
    d => d.viewer.events[0].touches = 1, d => d.viewer.events.pop()]) {
    const data = sample(); change(data); assert.throws(() => checkObservations(data));
  }
});
test('rejects overflow and invalid viewport values', () => {
  for (const change of [d => d.viewer.overflow = true, d => d.control.overflow = true,
    d => d.viewer.after.viewport.zoom = NaN]) {
    const data = sample(); change(data); assert.throws(() => checkObservations(data));
  }
});
