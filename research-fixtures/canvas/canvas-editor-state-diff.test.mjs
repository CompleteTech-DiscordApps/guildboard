import test from 'node:test';
import assert from 'node:assert/strict';
import {runInNewContext} from 'node:vm';
import {collectCanvasEditorStateDiff, compareCanvasEditorStateCapture} from './canvas-editor-state-diff.mjs';

const input = Object.freeze({
  viewport: Object.freeze({scrollX: 0, scrollY: -12, zoom: 1}),
  appState: Object.freeze({
    activeTool: Object.freeze({type: 'selection'}),
    selectedElementIds: Object.freeze({}),
    theme: 'dark',
    isLoading: false,
    openMenu: null,
  }),
});

const appState = (overrides = {}) => ({
  activeTool: {type: 'selection'},
  selectedElementIds: {},
  theme: 'dark',
  isLoading: false,
  openMenu: null,
  ...overrides,
});
const snapshot = (overrides = {}) => ({
  viewport: {scrollX: 0, scrollY: -12, zoom: 1},
  appState: appState(),
  ...overrides,
});
const capture = (serialized, loaded) => ({
  serialized: JSON.stringify(serialized),
  loaded,
});

function completeCapture() {
  const same = snapshot();
  return {
    input,
    captures: {
      local: {serialized: JSON.stringify(same), loaded: structuredClone(same)},
      database: {serialized: JSON.stringify(same), loaded: structuredClone(same)},
    },
  };
}

function stage(result, path, stageName) {
  assert.equal(result.valid, true);
  return result.paths[path][stageName];
}

test('reports preserved, omitted, defaulted, and changed app-state fields by path', () => {
  const data = completeCapture();
  const localJSON = snapshot({appState: appState({openMenu: undefined})});
  const localLoaded = snapshot({appState: appState({openMenu: 'canvas'})});
  const databaseJSON = snapshot({
    viewport: {scrollX: 3, scrollY: -12, zoom: 1},
    appState: appState({theme: 'light'}),
  });
  const databaseLoaded = snapshot({appState: appState({isLoading: true})});
  data.captures.local = capture(localJSON, localLoaded);
  data.captures.database = capture(databaseJSON, databaseLoaded);

  const result = compareCanvasEditorStateCapture(data);
  assert.deepEqual(stage(result, 'local', 'serialized').omitted, ['appState.openMenu']);
  assert.deepEqual(stage(result, 'local', 'loaded').changed, ['appState.openMenu']);
  assert.deepEqual(stage(result, 'database', 'serialized').changed,
    ['appState.theme', 'viewport.scrollX']);
  assert.deepEqual(stage(result, 'database', 'loaded').changed, ['appState.isLoading']);
  assert.deepEqual(stage(result, 'database', 'loaded').preserved,
    ['appState.activeTool', 'appState.openMenu', 'appState.selectedElementIds', 'appState.theme', 'viewport.scrollX', 'viewport.scrollY', 'viewport.zoom']);
});

test('classifies a loaded synthetic default separately from omission', () => {
  const data = completeCapture();
  const seededInput = {
    ...input,
    appState: {...input.appState, openMenu: undefined},
    defaults: {appState: {openMenu: 'canvas'}},
  };
  const serialized = snapshot({appState: {
    activeTool: {type: 'selection'}, selectedElementIds: {}, theme: 'dark', isLoading: false,
  }});
  const loaded = snapshot({appState: appState({openMenu: 'canvas'})});
  data.input = seededInput;
  data.captures.local = capture(serialized, loaded);
  const result = compareCanvasEditorStateCapture(data);
  const classification = stage(result, 'local', 'loaded');
  assert.ok(classification.defaulted.includes('appState.openMenu'));
  assert.ok(!classification.omitted.includes('appState.openMenu'));
});

test('distinguishes false, zero, and empty selection from absent values', () => {
  const data = completeCapture();
  const emptyButPresent = snapshot({
    viewport: {scrollX: 0, scrollY: -12, zoom: 1},
    appState: appState({isLoading: false, selectedElementIds: {}}),
  });
  data.captures.local = capture(emptyButPresent, structuredClone(emptyButPresent));
  const absent = snapshot({appState: {
    activeTool: {type: 'selection'}, theme: 'dark', openMenu: null,
  }});
  data.captures.database = capture(absent, structuredClone(absent));

  const result = compareCanvasEditorStateCapture(data);
  const local = stage(result, 'local', 'serialized');
  assert.ok(local.preserved.includes('appState.isLoading'));
  assert.ok(local.preserved.includes('appState.selectedElementIds'));
  const database = stage(result, 'database', 'serialized');
  assert.ok(database.omitted.includes('appState.isLoading'));
  assert.ok(database.omitted.includes('appState.selectedElementIds'));
  assert.ok(database.preserved.includes('viewport.scrollX'));
});

test('reports added editor fields as unknown without returning field contents', () => {
  const data = completeCapture();
  const extra = snapshot({appState: appState({privateEditorValue: 'synthetic-secret-shaped-value'})});
  data.captures.local = capture(extra, structuredClone(extra));
  const result = compareCanvasEditorStateCapture(data);
  assert.deepEqual(stage(result, 'local', 'serialized').unknownFields, ['appState.privateEditorValue']);
  assert.equal(JSON.stringify(result).includes('synthetic-secret-shaped-value'), false);
});

test('rejects malformed JSON and malformed loaded captures as names-only diagnostics', () => {
  const data = completeCapture();
  data.captures.local = {serialized: '{bad json', loaded: snapshot()};
  const malformedJSON = compareCanvasEditorStateCapture(data);
  assert.equal(malformedJSON.valid, false);
  assert.equal(JSON.stringify(malformedJSON).includes('{bad json'), false);

  data.captures.local = {serialized: JSON.stringify(snapshot()), loaded: {appState: null}};
  const malformedLoaded = compareCanvasEditorStateCapture(data);
  assert.equal(malformedLoaded.valid, false);
});

test('does not reuse classifications across independent runs', () => {
  const first = completeCapture();
  const changed = snapshot({appState: appState({theme: 'light'})});
  first.captures.local = capture(changed, structuredClone(changed));
  const firstResult = compareCanvasEditorStateCapture(first);
  assert.deepEqual(stage(firstResult, 'local', 'serialized').changed, ['appState.theme']);

  const second = completeCapture();
  const secondResult = compareCanvasEditorStateCapture(second);
  assert.deepEqual(stage(secondResult, 'local', 'serialized').changed, []);
  assert.deepEqual(stage(secondResult, 'local', 'serialized').preserved,
    ['appState.activeTool', 'appState.isLoading', 'appState.openMenu', 'appState.selectedElementIds', 'appState.theme', 'viewport.scrollX', 'viewport.scrollY', 'viewport.zoom']);
});

test('collector passes field lists into the isolated page and separates viewport from app state', async () => {
  const state = {
    scrollX: 8,
    scrollY: -4,
    zoom: {value: 1.25},
    activeTool: {type: 'selection'},
    selectedElementIds: {},
    theme: 'dark',
    isLoading: false,
    openMenu: null,
    currentItemFontFamily: 3,
  };
  const editor = {
    getAppState: () => state,
    getSceneElements: () => [],
    getFiles: () => ({}),
  };
  const assetSerialization = {
    serializeAsJSON: (_elements, appState) => JSON.stringify({appState}),
    loadFromBlob: async blob => JSON.parse(await blob.text()),
  };
  const page = {
    evaluate: (fn, argument) => runInNewContext(`(${fn.toString()})(argument)`, {
      argument,
      Blob,
      window: {editor, assetSerialization},
    }),
  };

  const result = await collectCanvasEditorStateDiff(page);
  assert.equal(result.valid, true);
  assert.deepEqual(result.unknownFields.input, []);
  assert.deepEqual(result.unknownFields.local, ['appState.currentItemFontFamily']);
  assert.deepEqual(result.unknownFields.database, ['appState.currentItemFontFamily']);
  for (const path of ['local', 'database']) {
    assert.deepEqual(stage(result, path, 'serialized').changed, []);
    assert.deepEqual(stage(result, path, 'loaded').changed, []);
    assert.ok(stage(result, path, 'serialized').preserved.includes('viewport.scrollX'));
    assert.ok(stage(result, path, 'serialized').preserved.includes('viewport.scrollY'));
    assert.ok(stage(result, path, 'serialized').preserved.includes('viewport.zoom'));
  }
});
