/**
 * Validate an observed clipboard paste against its selected source closure.
 * Correspondence is explicit and is never inferred from labels or array order.
 */
export function validatePasteClosure({
  sourceSelection,
  destinationBefore = [],
  observedCopies,
  correspondence,
  previousPastes = [],
}) {
  const fail = message => { throw new TypeError(`Invalid paste closure: ${message}`); };
  const array = (value, name) => {
    if (!Array.isArray(value)) fail(`${name} must be an array`);
    return value;
  };
  const sources = array(sourceSelection, 'sourceSelection');
  const before = array(destinationBefore, 'destinationBefore');
  const copies = array(observedCopies, 'observedCopies');
  const index = (elements, name) => {
    const result = new Map();
    for (const element of elements) {
      if (!element || typeof element.id !== 'string' || !element.id) fail(`${name} contains an element without an ID`);
      if (result.has(element.id)) fail(`${name} has duplicate element ID ${element.id}`);
      result.set(element.id, element);
    }
    return result;
  };
  const sourceById = index(sources, 'sourceSelection');
  const beforeById = index(before, 'destinationBefore');
  const copyById = index(copies, 'observedCopies');
  if (sourceById.size !== copyById.size) fail('source and copy counts differ');
  if (sources.some(element => element.isDeleted === true)) fail('source selection contains a tombstone');

  const pairs = correspondence instanceof Map
    ? [...correspondence]
    : Array.isArray(correspondence)
      ? correspondence.map(pair => Array.isArray(pair) ? pair : [pair?.sourceId, pair?.copyId])
      : correspondence && typeof correspondence === 'object'
        ? Object.entries(correspondence)
        : fail('correspondence must explicitly map source IDs to copy IDs');
  if (pairs.length !== sourceById.size) fail('correspondence must cover each source exactly once');
  const copyIdBySource = new Map();
  const sourceIdByCopy = new Map();
  for (const [sourceId, copyId] of pairs) {
    if (typeof sourceId !== 'string' || typeof copyId !== 'string' || !sourceById.has(sourceId)) fail('correspondence names an unknown source');
    if (copyIdBySource.has(sourceId) || sourceIdByCopy.has(copyId)) fail('correspondence contains duplicate IDs');
    if (!copyById.has(copyId)) fail(`corresponding copy ${copyId} is absent`);
    if (sourceById.has(copyId)) fail('a copy reuses a source element ID');
    if (beforeById.has(copyId)) fail('a copy reuses a destination element ID');
    copyIdBySource.set(sourceId, copyId);
    sourceIdByCopy.set(copyId, sourceId);
  }

  const priorIdentities = new Set();
  for (const prior of array(previousPastes, 'previousPastes')) {
    const priorElements = Array.isArray(prior) ? prior : prior?.elements;
    if (!Array.isArray(priorElements)) fail('previousPastes entries must contain element arrays');
    for (const element of priorElements) {
      if (element?.id) priorIdentities.add(element.id);
      for (const groupId of element?.groupIds ?? []) priorIdentities.add(groupId);
    }
  }

  const sourceGroups = new Set(sources.flatMap(element => element.groupIds ?? []));
  const groupMap = new Map();
  const copyGroupBySource = new Map();
  const copiedGroupIds = new Set();
  const existingIdentities = new Set(beforeById.keys());
  for (const element of before) for (const groupId of element.groupIds ?? []) existingIdentities.add(groupId);
  for (const source of sources) {
    const copy = copyById.get(copyIdBySource.get(source.id));
    if (copy.isDeleted === true) fail(`copy ${copy.id} is a tombstone`);
    if (copy.type !== source.type) fail(`copy ${copy.id} changed element type`);
    if (existingIdentities.has(copy.id) || sourceGroups.has(copy.id) || priorIdentities.has(copy.id) || copiedGroupIds.has(copy.id)) fail('an element ID was not freshly generated');
    const sourceGroupsForElement = source.groupIds ?? [];
    const copyGroupsForElement = copy.groupIds ?? [];
    if (!Array.isArray(sourceGroupsForElement) || !Array.isArray(copyGroupsForElement) || sourceGroupsForElement.length !== copyGroupsForElement.length) fail(`copy ${copy.id} does not preserve group membership`);
    if (new Set(sourceGroupsForElement).size !== sourceGroupsForElement.length || new Set(copyGroupsForElement).size !== copyGroupsForElement.length) fail(`copy ${copy.id} has duplicate group membership`);
    for (let i = 0; i < sourceGroupsForElement.length; i++) {
      const oldGroup = sourceGroupsForElement[i];
      const newGroup = copyGroupsForElement[i];
      if (typeof oldGroup !== 'string' || !oldGroup || typeof newGroup !== 'string' || !newGroup) fail(`copy ${copy.id} has invalid group identity`);
      if (oldGroup === newGroup || sourceGroups.has(newGroup) || existingIdentities.has(newGroup) || priorIdentities.has(newGroup) || copyById.has(newGroup)) fail('a group ID was not freshly generated');
      if (groupMap.has(oldGroup) && groupMap.get(oldGroup) !== newGroup) fail('shared source group membership was split');
      if (copyGroupBySource.has(newGroup) && copyGroupBySource.get(newGroup) !== oldGroup) fail('distinct source groups were merged');
      if (copiedGroupIds.has(newGroup) && groupMap.get(oldGroup) !== newGroup) fail('copied group IDs are not unique');
      groupMap.set(oldGroup, newGroup);
      copyGroupBySource.set(newGroup, oldGroup);
      copiedGroupIds.add(newGroup);
      if (priorIdentities.has(newGroup)) fail('a group ID overlaps a previous paste');
    }
  }
  if (sourceIdByCopy.size !== copyById.size) fail('observed copies include unmapped elements');

  const mappedLink = (id, owner) => id == null ? null : copyIdBySource.has(id)
    ? copyIdBySource.get(id) : fail(`source link from ${owner} escapes the selected closure`);
  for (const source of sources) {
    const copy = copyById.get(copyIdBySource.get(source.id));
    const expectedContainer = mappedLink(source.containerId ?? null, source.id);
    if ((copy.containerId ?? null) !== expectedContainer) fail(`copy ${copy.id} has a non-closed container link`);
    const sourceBound = source.boundElements ?? [];
    const copyBound = copy.boundElements ?? [];
    if (!Array.isArray(sourceBound) || !Array.isArray(copyBound) || sourceBound.length !== copyBound.length) fail(`copy ${copy.id} has incomplete bound links`);
    const sourceBoundKeys = sourceBound.map(bound => `${bound?.type}\0${bound?.id}`);
    const copyBoundKeys = copyBound.map(bound => `${bound?.type}\0${bound?.id}`);
    if (new Set(sourceBoundKeys).size !== sourceBoundKeys.length || new Set(copyBoundKeys).size !== copyBoundKeys.length) fail(`copy ${copy.id} has duplicate bound links`);
    for (const bound of sourceBound) {
      if (!bound || typeof bound.id !== 'string') fail(`source ${source.id} has malformed bound link`);
      const id = mappedLink(bound.id, source.id);
      if (!copyBound.some(actual => actual?.id === id && actual?.type === bound.type)) fail(`copy ${copy.id} has a non-reciprocal bound link`);
    }
    for (const bound of copyBound) {
      if (!bound || !sourceIdByCopy.has(bound.id)) fail(`copy ${copy.id} links outside the copied closure`);
    }
    if (source.containerId != null) {
      const container = copyById.get(copyIdBySource.get(source.containerId));
      if (!(container.boundElements ?? []).some(bound => bound?.id === copy.id && bound.type === 'text')) fail('container and text links are not reciprocal');
    }
  }
  return {elements: copies, elementMap: new Map(copyIdBySource), groupMap};
}
