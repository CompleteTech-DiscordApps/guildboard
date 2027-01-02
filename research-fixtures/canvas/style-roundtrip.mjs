const TEXT_FIELDS = ['fontSize', 'textAlign'];
const SHAPE_FILL_FIELDS = ['backgroundColor', 'fillStyle'];
const COMMON_FIELDS = ['strokeColor', 'opacity'];
const FILLED_TYPES = new Set(['rectangle', 'ellipse', 'diamond', 'text']);

function fieldsFor(element) {
  return [
    ...COMMON_FIELDS,
    ...(FILLED_TYPES.has(element.type) ? SHAPE_FILL_FIELDS : []),
    ...(element.type === 'text' ? TEXT_FIELDS : []),
  ];
}

function hasObservation(element, field) {
  return Object.hasOwn(element, field) && element[field] !== undefined;
}

function indexElements(elements, side, result) {
  const byId = new Map();
  const duplicateIds = new Set();

  elements.forEach((element, index) => {
    if (!element || typeof element !== 'object' || typeof element.id !== 'string' || element.id.length === 0) {
      result.missingIds.push({side, index});
      return;
    }
    if (byId.has(element.id)) {
      duplicateIds.add(element.id);
      return;
    }
    byId.set(element.id, element);
  });

  return {byId, duplicateIds};
}

/** Compare selected style observations by preserved element ID without reading text. */
export function compareStyleObservations(before, after) {
  const result = {
    addedIds: [],
    changed: [],
    duplicateIds: [],
    missingFields: [],
    missingIds: [],
    removedIds: [],
  };
  const left = indexElements(before, 'before', result);
  const right = indexElements(after, 'after', result);
  const duplicateIds = new Set([...left.duplicateIds, ...right.duplicateIds]);

  result.duplicateIds.push(...duplicateIds);

  for (const [id, element] of left.byId) {
    if (duplicateIds.has(id)) continue;
    const counterpart = right.byId.get(id);
    if (!counterpart) {
      result.removedIds.push(id);
      continue;
    }

    const fields = new Set([...fieldsFor(element), ...fieldsFor(counterpart)]);
    for (const field of fields) {
      const hadBefore = hasObservation(element, field);
      const hasAfter = hasObservation(counterpart, field);
      if (!hadBefore) result.missingFields.push({id, side: 'before', field});
      if (!hasAfter) result.missingFields.push({id, side: 'after', field});
      if (hadBefore && hasAfter && !Object.is(element[field], counterpart[field])) {
        result.changed.push({id, field, before: element[field], after: counterpart[field]});
      }
    }
  }

  for (const id of right.byId.keys()) {
    if (!left.byId.has(id) && !duplicateIds.has(id)) result.addedIds.push(id);
  }

  return result;
}
