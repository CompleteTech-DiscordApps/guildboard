import {test} from 'node:test';
import assert from 'node:assert/strict';
import {checkObservations, selectFreehand} from './touch-navigation-probe.mjs';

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


test('focuses the editor before selecting and verifying freehand', async () => {
  const calls = [];
  const page = {
    locator(selector) { assert.equal(selector, '.excalidraw'); return {async click() { calls.push('focus'); }}; },
    keyboard: {async press(key) { assert.equal(key, 'p'); assert.deepEqual(calls, ['focus']); calls.push('shortcut'); }},
    async waitForFunction() { assert.deepEqual(calls, ['focus', 'shortcut']); calls.push('verify'); },
  };
  await selectFreehand(page);
  assert.deepEqual(calls, ['focus', 'shortcut', 'verify']);
});

test('requires a callback with the same live new stroke as the final scene', () => {
  for (const callbackElement of [{id: 'other', type: 'freedraw', isDeleted: false},
    {id: 'draw', type: 'freedraw', isDeleted: true},
    {id: 'other', type: 'freedraw', isDeleted: true}]) {
    const data = sample();
    data.control.callbacks = [{elements: [...scene, callbackElement]}];
    assert.throws(() => checkObservations(data));
  }
});

test('rejects canceled and out-of-order touch trials', () => {
  for (const trial of ['viewer', 'control']) {
    const count = trial === 'viewer' ? 2 : 1;
    for (const trace of [
      [{type: 'touchstart', trusted: true, touches: count}, {type: 'touchmove', trusted: true, touches: count},
        {type: 'touchcancel', trusted: true, touches: count - 1}, {type: 'touchend', trusted: true, touches: 0}],
      events(count).reverse(),
      [events(count)[0], events(count)[2], events(count)[1]],
    ]) {
      const data = sample(); data[trial].events = trace;
      assert.throws(() => checkObservations(data));
    }
  }
});

test('accepts sequential contact starts and ends around a two-contact move', () => {
  const data = sample();
  data.viewer.events = [{type: 'touchstart', trusted: true, touches: 1}, ...events(2).slice(0, 2),
    {type: 'touchend', trusted: true, touches: 1}, {type: 'touchend', trusted: true, touches: 0}];
  assert.doesNotThrow(() => checkObservations(data));
});
