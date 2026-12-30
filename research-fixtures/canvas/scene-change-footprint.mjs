const GEOMETRY_FIELDS = ['x', 'y', 'width', 'height'];

function indexScene(sample, label) {
  if (!sample || typeof sample !== 'object' || !Array.isArray(sample.elements)) {
    throw new TypeError(`${label} must have an elements array`);
  }

  const byId = new Map();
  for (const element of sample.elements) {
    if (!element || typeof element !== 'object' || typeof element.id !== 'string' || element.id.length === 0) {
      throw new TypeError(`${label} elements must have a non-empty string id`);
    }
    if (byId.has(element.id)) throw new TypeError(`${label} has repeated element id: ${element.id}`);
    for (const field of GEOMETRY_FIELDS) {
      if (typeof element[field] !== 'number' || !Number.isFinite(element[field])) {
        throw new TypeError(`${label} element ${element.id} has malformed ${field}`);
      }
    }
    if (typeof element.isDeleted !== 'boolean') {
      throw new TypeError(`${label} element ${element.id} has malformed isDeleted`);
    }
    byId.set(element.id, element);
  }
  return byId;
}

/**
 * Describe the captured-field differences between two recordSceneChange samples.
 * This is an observation helper only; it does not infer intent or authorize writes.
 */
export function compareSceneChangeFootprint(previous, current) {
  const before = indexScene(previous, 'previous sample');
  const after = indexScene(current, 'current sample');
  const added = [];
  const missing = [];
  const tombstoneTransitions = [];
  const geometryChanges = [];
  const typeChanges = [];
  const versionOnly = [];
  const commonLiveBefore = [...before].flatMap(([id, old]) => {
    const currentElement = after.get(id);
    return currentElement && !old.isDeleted && !currentElement.isDeleted ? [id] : [];
  });
  const commonLiveAfter = [];

  for (const [id, element] of after) {
    const old = before.get(id);
    if (!old) {
      added.push(id);
      continue;
    }

    if (old.isDeleted !== element.isDeleted) {
      tombstoneTransitions.push({id, from: old.isDeleted, to: element.isDeleted});
    }
    const changedGeometry = GEOMETRY_FIELDS.filter(field => old[field] !== element[field]);
    if (changedGeometry.length) geometryChanges.push({id, fields: changedGeometry});
    if (old.type !== element.type) typeChanges.push({id, from: old.type, to: element.type});

    const onlyVersionChanged = old.version !== element.version
      && changedGeometry.length === 0
      && old.type === element.type
      && old.isDeleted === element.isDeleted;
    if (onlyVersionChanged) versionOnly.push(id);

    if (!old.isDeleted && !element.isDeleted) commonLiveAfter.push(id);
  }

  for (const id of before.keys()) {
    if (!after.has(id)) missing.push(id);
  }

  const afterRank = new Map(commonLiveAfter.map((id, index) => [id, index]));
  const orderChanges = commonLiveBefore.flatMap((id, beforeIndex) => {
    const afterIndex = afterRank.get(id);
    return beforeIndex === afterIndex ? [] : [{id, from: beforeIndex, to: afterIndex}];
  });

  return {added, missing, tombstoneTransitions, geometryChanges, typeChanges, versionOnly, orderChanges};
}
