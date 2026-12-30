/**
 * Read-only synthetic observer for viewer scene drift. This compares each
 * recorded editor observation with the most recently supplied accepted scene;
 * it does not perform server authorization or decide whether an update is valid.
 */

const GEOMETRY_FIELDS = Object.freeze(['type', 'x', 'y', 'width', 'height', 'angle', 'points']);
export const UNCHECKED_SCENE_FIELDS = Object.freeze([
  'text, fontSize, fontFamily, textAlign, verticalAlign and baseline',
  'strokeColor, backgroundColor, fillStyle, strokeWidth, strokeStyle, roughness and opacity',
  'groupIds, boundElements, link, locked and frameId',
  'customData, version, versionNonce and all other unlisted element properties',
  'file contents and metadata (only file keys are projected)',
  'viewport and other app state (intentionally ignored)',
]);

function cloneProjection(elements, files) {
  if (!Array.isArray(elements)) throw new TypeError('elements must be an array');
  if (!files || typeof files !== 'object' || Array.isArray(files)) {
    throw new TypeError('files must be an object');
  }
  const ids = new Set();
  const projected = elements.map(element => {
    if (!element || typeof element !== 'object' || typeof element.id !== 'string') {
      throw new TypeError('each element must have a string id');
    }
    if (ids.has(element.id)) throw new TypeError('element ids must be unique');
    ids.add(element.id);
    const projection = {
      id: element.id,
      type: element.type,
      isDeleted: element.isDeleted === true,
      index: element.index,
    };
    for (const field of GEOMETRY_FIELDS) {
      if (Object.hasOwn(element, field)) {
        projection[field] = field === 'points' && element[field] != null
          ? structuredClone(element[field])
          : element[field];
      }
    }
    return projection;
  });
  projected.sort((left, right) => left.id < right.id ? -1 : left.id > right.id ? 1 : 0);
  return {elements: projected, files: Object.keys(files).sort()};
}

function equal(left, right) {
  return JSON.stringify(left) === JSON.stringify(right);
}

function compare(baseline, observed, observation) {
  const changes = [];
  const before = new Map(baseline.elements.map(element => [element.id, element]));
  const after = new Map(observed.elements.map(element => [element.id, element]));
  const ids = [...new Set([...before.keys(), ...after.keys()])].sort();
  const elementSet = ids.filter(id => !before.has(id) || !after.has(id));
  const geometry = [];
  const deletion = [];
  const layerOrder = [];

  for (const id of ids) {
    const previous = before.get(id);
    const current = after.get(id);
    if (!previous || !current) continue;
    const changedGeometry = GEOMETRY_FIELDS.filter(field =>
      !equal(previous[field], current[field]));
    if (changedGeometry.length) geometry.push({id, fields: changedGeometry});
    if (previous.isDeleted !== current.isDeleted) deletion.push(id);
    if (!equal(previous.index, current.index)) layerOrder.push(id);
  }

  if (elementSet.length) changes.push({kind: 'elementSet', elements: elementSet});
  if (geometry.length) changes.push({kind: 'geometry', elements: geometry});
  if (deletion.length) changes.push({kind: 'deletion', elements: deletion});
  if (layerOrder.length) changes.push({kind: 'layerOrder', elements: layerOrder});
  if (!equal(baseline.files, observed.files)) changes.push({kind: 'files'});
  return changes.map(change => ({observation, ...change}));
}

export function createViewerSceneDriftRecorder({maxObservations = 200} = {}) {
  if (!Number.isSafeInteger(maxObservations) || maxObservations < 1) {
    throw new RangeError('maxObservations must be a positive safe integer');
  }
  let baseline = null;
  let acceptedBaselines = 0;
  let observations = 0;
  let capReached = false;
  const changes = [];

  function acceptBaseline({elements, files}) {
    baseline = cloneProjection(elements, files);
    acceptedBaselines += 1;
  }

  function recordSceneChange(elements, _appState, files) {
    if (observations >= maxObservations) {
      capReached = true;
      return false;
    }
    const observed = cloneProjection(elements, files);
    observations += 1;
    if (observations === maxObservations) capReached = true;
    if (baseline) changes.push(...compare(baseline, observed, observations));
    return true;
  }

  function result() {
    const hasBaseline = baseline !== null;
    const evidence = observations === 0 ? 'empty' : hasBaseline ? 'observed' : 'missing-baseline';
    return {
      evidence,
      drift: observations === 0 || !hasBaseline ? null : changes.length > 0,
      observations,
      acceptedBaselines,
      complete: !capReached,
      changes: changes.map(change => structuredClone(change)),
      uncheckedFields: [...UNCHECKED_SCENE_FIELDS],
    };
  }

  return Object.freeze({acceptBaseline, recordSceneChange, result});
}
