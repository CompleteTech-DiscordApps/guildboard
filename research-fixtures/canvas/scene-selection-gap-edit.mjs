function clone(value) {
  return structuredClone(value);
}

function validateScene(scene) {
  if (!Array.isArray(scene)) throw new TypeError('scene must be an array');
  const byId = new Map();
  for (const element of scene) {
    if (!element || typeof element !== 'object' || Array.isArray(element) || typeof element.id !== 'string') {
      throw new TypeError('scene elements must have string IDs');
    }
    if (byId.has(element.id)) throw new TypeError(`duplicate scene ID ${element.id}`);
    for (const field of ['x', 'y', 'width', 'height']) {
      if (typeof element[field] !== 'number' || !Number.isFinite(element[field])) {
        throw new TypeError(`box ${element.id} must have finite ${field}`);
      }
    }
    if (element.width < 0 || element.height < 0) {
      throw new RangeError(`box ${element.id} must have non-negative dimensions`);
    }
    byId.set(element.id, element);
  }
  return byId;
}

function validateIds(ids, name) {
  if (!Array.isArray(ids) || ids.some((id) => typeof id !== 'string')) {
    throw new TypeError(`${name} must be an array of strings`);
  }
  if (new Set(ids).size !== ids.length) throw new TypeError(`${name} must not contain duplicates`);
}

/** Preview an ordered edge-to-edge gap edit without mutating the supplied scene. */
export function previewSelectionGapEdit(scene, orderedIds, options) {
  const byId = validateScene(scene);
  validateIds(orderedIds, 'orderedIds');
  if (!options || typeof options !== 'object' || Array.isArray(options)) {
    throw new TypeError('options must be an object');
  }

  const { axis, gap, fixedId, fixedIds = [], bounds = { min: -1_000_000, max: 1_000_000 } } = options;
  if (axis !== 'x' && axis !== 'y') throw new TypeError('axis must be x or y');
  if (typeof gap !== 'number' || !Number.isFinite(gap) || gap < 0) {
    throw new RangeError('gap must be a finite non-negative number');
  }
  if (typeof fixedId !== 'string') throw new TypeError('fixedId must be a string');
  validateIds(fixedIds, 'fixedIds');
  if (!bounds || typeof bounds !== 'object' || Array.isArray(bounds) ||
      typeof bounds.min !== 'number' || !Number.isFinite(bounds.min) ||
      typeof bounds.max !== 'number' || !Number.isFinite(bounds.max) || bounds.min > bounds.max) {
    throw new TypeError('bounds must have finite min and max with min <= max');
  }
  if (orderedIds.length < 3) throw new RangeError('orderedIds must contain an interior fixed member');

  const ordered = orderedIds.map((id) => {
    const element = byId.get(id);
    if (!element || element.isDeleted) throw new RangeError(`ordered box ${id} is missing`);
    return element;
  });
  const fixedIndex = orderedIds.indexOf(fixedId);
  if (fixedIndex <= 0 || fixedIndex >= ordered.length - 1) {
    throw new RangeError('fixedId must identify an interior ordered box');
  }
  for (const id of fixedIds) {
    if (!byId.has(id)) throw new RangeError(`fixed box ${id} is missing`);
    if (!orderedIds.includes(id)) throw new RangeError(`fixed box ${id} is not ordered`);
  }
  const otherFixedIds = new Set(fixedIds.filter((id) => id !== fixedId));
  const positionField = axis;
  const sizeField = axis === 'x' ? 'width' : 'height';
  const desired = new Map([[fixedId, ordered[fixedIndex][positionField]]]);

  for (let index = fixedIndex - 1; index >= 0; index -= 1) {
    const next = ordered[index + 1];
    desired.set(ordered[index].id, desired.get(next.id) - gap - ordered[index][sizeField]);
  }
  for (let index = fixedIndex + 1; index < ordered.length; index += 1) {
    const previous = ordered[index - 1];
    desired.set(ordered[index].id, desired.get(previous.id) + previous[sizeField] + gap);
  }

  for (const element of ordered) {
    const nextPosition = desired.get(element.id);
    if (!Number.isFinite(nextPosition) || nextPosition < bounds.min ||
        nextPosition + element[sizeField] > bounds.max) {
      throw new RangeError(`layout exceeds bounds for box ${element.id}`);
    }
    const mustRemainStill = (element.locked === true && element.id !== fixedId) || otherFixedIds.has(element.id);
    if (mustRemainStill && !Object.is(nextPosition, element[positionField])) {
      const kind = otherFixedIds.has(element.id) ? 'fixed' : 'locked';
      throw new RangeError(`${kind} box ${element.id} would need to move`);
    }
  }

  return scene.map((element) => {
    if (!desired.has(element.id)) return clone(element);
    return { ...clone(element), [positionField]: desired.get(element.id) };
  });
}
