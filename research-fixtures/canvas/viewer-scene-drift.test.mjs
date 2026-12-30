import assert from 'node:assert/strict';
import test from 'node:test';
import {createViewerSceneDriftRecorder} from './viewer-scene-drift.mjs';

const rect = (overrides = {}) => ({
  id: 'shape', type: 'rectangle', x: 10, y: 20, width: 30, height: 40,
  angle: 0, points: null, index: 'a0', isDeleted: false, ...overrides,
});
const scene = (elements = [rect()], files = {}) => ({elements, files});
const observe = (recorder, value) => recorder.recordSceneChange(value.elements, {}, value.files);

test('remote refresh replaces the explicit baseline and later viewport navigation is allowed', () => {
  const recorder = createViewerSceneDriftRecorder();
  recorder.acceptBaseline(scene());
  const remote = scene([rect({x: 80, index: 'a1'})], {remote: {}});
  recorder.acceptBaseline(remote);
  observe(recorder, remote);
  recorder.recordSceneChange(remote.elements, {scrollX: 500, scrollY: 200, zoom: {value: 2}}, remote.files);
  const result = recorder.result();
  assert.equal(result.drift, false);
  assert.equal(result.observations, 2);
  assert.deepEqual(result.changes, []);
});

test('a one-observation insertion is reported even when a later observation restores the baseline', () => {
  const recorder = createViewerSceneDriftRecorder();
  const baseline = scene();
  recorder.acceptBaseline(baseline);
  observe(recorder, scene([rect(), rect({id: 'brief-insertion'})]));
  observe(recorder, baseline);
  const result = recorder.result();
  assert.equal(result.drift, true);
  assert.equal(result.changes.length, 1);
  assert.equal(result.changes[0].kind, 'elementSet');
  assert.equal(result.changes[0].observation, 1);
});

test('geometry, deletion and layer order differences are checked against the latest baseline', () => {
  const recorder = createViewerSceneDriftRecorder();
  recorder.acceptBaseline(scene([rect(), rect({id: 'second', x: 60, index: 'a1'})]));
  observe(recorder, scene([
    rect({x: 11, isDeleted: true, index: 'a2'}),
    rect({id: 'second', x: 60, index: 'a0'}),
  ]));
  const result = recorder.result();
  assert.equal(result.drift, true);
  assert.deepEqual(result.changes.map(change => change.kind), ['geometry', 'deletion', 'layerOrder']);
  assert.deepEqual(result.changes[0].elements, [{id: 'shape', fields: ['x']}]);
  assert.deepEqual(result.changes[1].elements, ['shape']);
  assert.deepEqual(result.changes[2].elements, ['second', 'shape']);
});

test('file key ordering does not count as drift, while a changed key set does', () => {
  const recorder = createViewerSceneDriftRecorder();
  recorder.acceptBaseline(scene([], {alpha: {}, beta: {}}));
  observe(recorder, scene([], {beta: {}, alpha: {}}));
  observe(recorder, scene([], {alpha: {}, gamma: {}}));
  const result = recorder.result();
  assert.equal(result.drift, true);
  assert.equal(result.changes.length, 1);
  assert.equal(result.changes[0].kind, 'files');
});

test('empty evidence is reported as unobserved rather than clean', () => {
  const recorder = createViewerSceneDriftRecorder();
  recorder.acceptBaseline(scene());
  const result = recorder.result();
  assert.equal(result.drift, null);
  assert.equal(result.evidence, 'empty');
  assert.equal(result.observations, 0);
  assert.equal(result.complete, true);
});

test('reaching the recorder cap marks evidence incomplete and preserves captured findings', () => {
  const recorder = createViewerSceneDriftRecorder({maxObservations: 2});
  const baseline = scene();
  recorder.acceptBaseline(baseline);
  observe(recorder, scene([rect({x: 99})]));
  observe(recorder, baseline);
  observe(recorder, scene([rect({y: 999})]));
  const result = recorder.result();
  assert.equal(result.observations, 2);
  assert.equal(result.complete, false);
  assert.equal(result.drift, true);
  assert.deepEqual(result.changes[0].elements, [{id: 'shape', fields: ['x']}]);
});

test('each observation compares to the last explicitly accepted baseline', () => {
  const recorder = createViewerSceneDriftRecorder();
  recorder.acceptBaseline(scene());
  observe(recorder, scene([rect({x: 11})]));
  recorder.acceptBaseline(scene([rect({x: 11})]));
  observe(recorder, scene([rect({x: 11})]));
  assert.equal(recorder.result().changes.length, 1);
  assert.equal(recorder.result().changes[0].observation, 1);
});
