/**
 * Remap one already-closed synthetic selection for one paste.
 *
 * This deliberately does not discover references or expand a selection. The
 * caller supplies the selected elements and an allocator that returns one
 * fresh string ID at a time. IDs in unavailableIds (including tombstones) are
 * reserved, as are IDs allocated earlier in this paste.
 */
export function remapClosedSelection(elements, allocateId, unavailableIds = []) {
  if (!Array.isArray(elements)) throw new TypeError('elements must be an array');
  if (typeof allocateId !== 'function') throw new TypeError('allocateId must be a function');

  const unavailable = new Set(unavailableIds);
  const elementIds = elements.map(element => element?.id);
  if (elementIds.some(id => typeof id !== 'string' || id.length === 0)) {
    throw new TypeError('every element must have a non-empty string id');
  }
  if (new Set(elementIds).size !== elementIds.length) throw new Error('duplicate element id');

  const groupIds = [];
  for (const element of elements) {
    if (element.groupIds === undefined) continue;
    if (!Array.isArray(element.groupIds) || element.groupIds.some(id => typeof id !== 'string' || !id)) {
      throw new TypeError('groupIds must contain non-empty strings');
    }
    groupIds.push(...element.groupIds);
  }

  const originals = [...new Set([...elementIds, ...groupIds])].sort();
  const mapping = new Map();
  // A paste must be fresh against both the destination scene and the source
  // IDs. A malformed or overly permissive allocator must not retain an ID.
  const reserved = new Set([...unavailable, ...originals]);
  for (const original of originals) {
    const fresh = allocateId(new Set(reserved));
    if (typeof fresh !== 'string' || fresh.length === 0) throw new Error('ID allocation failed');
    if (reserved.has(fresh)) throw new Error(`ID allocator returned a collision: ${fresh}`);
    reserved.add(fresh);
    mapping.set(original, fresh);
  }

  const mappedReference = value => mapping.get(value) ?? value;
  const copies = elements.map(element => {
    const copy = structuredClone(element);
    copy.id = mapping.get(element.id);
    if (Array.isArray(copy.groupIds)) copy.groupIds = [...new Set(copy.groupIds.map(id => mapping.get(id)))];
    if (copy.containerId != null) copy.containerId = mappedReference(copy.containerId);
    if (Array.isArray(copy.boundElements)) {
      copy.boundElements = copy.boundElements.map(reference => ({
        ...reference,
        id: mappedReference(reference.id),
      }));
    }
    for (const key of ['startBinding', 'endBinding']) {
      if (copy[key]?.elementId != null) {
        copy[key] = {...copy[key], elementId: mappedReference(copy[key].elementId)};
      }
    }
    return copy;
  });

  return {mapping, elements: copies};
}
