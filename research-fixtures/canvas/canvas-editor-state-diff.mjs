const APP_STATE_FIELDS = Object.freeze([
  'activeTool', 'selectedElementIds', 'theme', 'isLoading', 'openMenu',
  'gridModeEnabled', 'zenModeEnabled', 'viewModeEnabled', 'penMode',
]);
const VIEWPORT_FIELDS = Object.freeze(['scrollX', 'scrollY', 'zoom']);
const APP_STATE_SET = new Set(APP_STATE_FIELDS);
const VIEWPORT_SET = new Set(VIEWPORT_FIELDS);
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const owns = (value, key) => record(value) && Object.hasOwn(value, key);

function normalizeAppState(value) {
  if (!record(value)) throw new TypeError('appState is missing');
  const state = {};
  for (const field of APP_STATE_FIELDS) {
    if (!owns(value, field)) continue;
    const raw = value[field];
    state[field] = field === 'activeTool' && record(raw) && owns(raw, 'type') ? raw.type : raw;
  }
  return state;
}

function normalizeViewport(value) {
  if (!record(value)) throw new TypeError('viewport is missing');
  const viewport = {};
  for (const field of VIEWPORT_FIELDS) {
    if (!owns(value, field)) continue;
    const raw = value[field];
    viewport[field] = field === 'zoom' && record(raw) && owns(raw, 'value') ? raw.value : raw;
  }
  return viewport;
}

function equal(a, b) {
  if (Object.is(a, b)) return true;
  if (Array.isArray(a) || Array.isArray(b)) {
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((x, i) => equal(x, b[i]));
  }
  if (!record(a) || !record(b)) return false;
  const ak = Object.keys(a).sort();
  const bk = Object.keys(b).sort();
  return ak.length === bk.length && ak.every((key, i) => key === bk[i] && equal(a[key], b[key]));
}

function flatten(input) {
  const fields = {};
  for (const key of VIEWPORT_FIELDS) if (owns(input.viewport, key)) fields[`viewport.${key}`] = input.viewport[key];
  for (const key of APP_STATE_FIELDS) if (owns(input.appState, key)) {
    const value = input.appState[key];
    fields[`appState.${key}`] = key === 'activeTool' && record(value) && owns(value, 'type') ? value.type : value;
  }
  return fields;
}

function flattenCapture(capture) {
  if (!record(capture) || !record(capture.viewport)) throw new TypeError('viewport is missing');
  const appState = normalizeAppState(capture.appState);
  const viewport = normalizeViewport(capture.viewport);
  return {
    fields: {
      ...Object.fromEntries(Object.entries(viewport).map(([k, v]) => [`viewport.${k}`, v])),
      ...Object.fromEntries(Object.entries(appState).map(([k, v]) => [`appState.${k}`, v])),
    },
    unknown: Object.keys(capture.appState).filter(key => !APP_STATE_SET.has(key) && !VIEWPORT_SET.has(key)).map(key => `appState.${key}`),
  };
}

function parseSerialized(value) {
  if (typeof value !== 'string') throw new TypeError('serialized capture must be JSON text');
  return JSON.parse(value);
}

function defaultField(defaults, path) {
  const [group, field] = path.split('.');
  if (!owns(defaults, group) || !owns(defaults[group], field)) return {present: false};
  const value = defaults[group][field];
  return {present: true, value: group === 'appState' && field === 'activeTool' && record(value) && owns(value, 'type') ? value.type : value};
}

function classify(expected, output, defaults, unknownFields = []) {
  const result = {preserved: [], omitted: [], defaulted: [], changed: [], unknownFields};
  const keys = new Set([...Object.keys(expected), ...Object.keys(output)]);
  for (const path of [...keys].sort()) {
    const hasInput = Object.hasOwn(expected, path);
    const hasOutput = Object.hasOwn(output, path);
    if (hasInput && !hasOutput) result.omitted.push(path);
    else if (hasInput && hasOutput && equal(expected[path], output[path])) result.preserved.push(path);
    else if (hasInput && hasOutput && expected[path] === undefined) {
      const knownDefault = defaultField(defaults, path);
      if (knownDefault.present && equal(output[path], knownDefault.value)) result.defaulted.push(path);
      else result.changed.push(path);
    }
    else if (hasOutput && !hasInput) {
      const knownDefault = defaultField(defaults, path);
      if (knownDefault.present && equal(output[path], knownDefault.value)) result.defaulted.push(path);
      else result.changed.push(path);
    } else if (hasInput && hasOutput) result.changed.push(path);
  }
  return result;
}

/** Compare synthetic captures and return field names only, never captured values. */
export function compareCanvasEditorStateCapture({input, captures} = {}) {
  try {
    if (!record(input) || !record(input.viewport) || !record(input.appState) || !record(captures)) {
      throw new TypeError('input or captures missing');
    }
    const expected = flatten(input);
    const paths = {};
    const unknownFields = {input: [], local: [], database: []};
    unknownFields.input = Object.keys(input.appState).filter(key => !APP_STATE_SET.has(key)).map(key => `appState.${key}`).sort();
    for (const path of ['local', 'database']) {
      const pair = captures[path];
      if (!record(pair)) throw new TypeError(`${path} capture missing`);
      const serialized = flattenCapture(parseSerialized(pair.serialized));
      const loaded = flattenCapture(pair.loaded);
      unknownFields[path] = [...new Set([...serialized.unknown, ...loaded.unknown])].sort();
      paths[path] = {
        serialized: classify(expected, serialized.fields, input.defaults, serialized.unknown),
        loaded: classify(expected, loaded.fields, input.defaults, loaded.unknown),
      };
    }
    return {valid: true, paths, unknownFields};
  } catch {
    return {valid: false, reason: 'malformed-capture'};
  }
}

/** Collect local and database round trips from an already-open fixture page. */
export async function collectCanvasEditorStateDiff(page, frame = () => Promise.resolve()) {
  if (!page || typeof page.evaluate !== 'function') throw new TypeError('an open fixture page is required');
  await frame();
  const captures = await page.evaluate(async ({viewportFields, appStateFields}) => {
    const editor = window.editor;
    const api = window.assetSerialization;
    if (!editor || !api || typeof api.serializeAsJSON !== 'function' || typeof api.loadFromBlob !== 'function') {
      throw new Error('fixture serialization API unavailable');
    }
    const state = editor.getAppState();
    const input = {
      viewport: {},
      appState: {},
    };
    for (const key of viewportFields) {
      if (!Object.hasOwn(state, key)) continue;
      const value = state[key];
      input.viewport[key] = key === 'zoom' && value && typeof value === 'object' ? value.value : value;
    }
    for (const key of appStateFields) {
      if (!Object.hasOwn(state, key)) continue;
      const value = state[key];
      input.appState[key] = key === 'activeTool' && value && typeof value === 'object' ? value.type : value;
    }
    const roundTrip = async type => {
      const json = api.serializeAsJSON(editor.getSceneElements(), state, editor.getFiles(), type);
      const serialized = JSON.parse(json);
      const loaded = await api.loadFromBlob(new Blob([json], {type: 'application/json'}), null, null);
      const captureState = appState => ({
        viewport: Object.fromEntries(viewportFields.filter(key => Object.hasOwn(appState, key)).map(key => [
          key,
          key === 'zoom' && appState[key] && typeof appState[key] === 'object' ? appState[key].value : appState[key],
        ])),
        appState: Object.fromEntries(Object.entries(appState).filter(([key]) => !viewportFields.includes(key))),
      });
      const serializedCapture = captureState(serialized.appState);
      const loadedCapture = captureState(loaded.appState);
      return {
        serialized: JSON.stringify(serializedCapture),
        loaded: loadedCapture,
      };
    };
    return {input, local: await roundTrip('local'), database: await roundTrip('database')};
  }, {viewportFields: [...VIEWPORT_FIELDS], appStateFields: [...APP_STATE_FIELDS]});
  return compareCanvasEditorStateCapture({input: captures.input, captures});
}
