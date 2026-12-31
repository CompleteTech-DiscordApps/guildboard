import { projectLayerSelection } from './layer-selection.mjs';

const GEOMETRY_FIELDS = ['x', 'y', 'width', 'height', 'angle', 'points'];
const STYLE_FIELDS = [
  'strokeColor', 'backgroundColor', 'fillStyle', 'strokeWidth', 'strokeStyle',
  'roughness', 'opacity', 'roundness',
];

function copy(value) {
  return structuredClone(value);
}

function validateIds(ids, name) {
  if (!Array.isArray(ids) || ids.some((id) => typeof id !== 'string')) {
    throw new TypeError(`${name} must be an array of strings`);
  }
  return [...new Set(ids)];
}

function indexScene(scene) {
  if (!Array.isArray(scene)) throw new TypeError('scene must be an array');
  const byId = new Map();
  const duplicates = new Set();
  for (const element of scene) {
    if (!element || typeof element !== 'object' || Array.isArray(element) || typeof element.id !== 'string') {
      throw new TypeError('scene elements must have string IDs');
    }
    if (byId.has(element.id)) duplicates.add(element.id);
    else byId.set(element.id, element);
  }
  return { byId, duplicates: [...duplicates].sort() };
}

/** Capture detached scene values and the initial selected identities for a later comparison. */
export function captureSceneSelectionTransformSnapshot(scene, selectedIds, companionIds = []) {
  const selected = validateIds(selectedIds, 'selectedIds');
  const companions = validateIds(companionIds, 'companionIds');
  const sceneCopy = copy(scene);
  const projection = projectLayerSelection(sceneCopy, selected);
  const ids = [...new Set([...projection.live, ...projection.vanished, ...companions])];
  const indexed = indexScene(sceneCopy);

  return {
    scene: sceneCopy,
    selectedIds: [...projection.live],
    vanishedSelectedIds: [...projection.vanished],
    companionIds: companions,
    targetIds: ids,
    duplicateIds: indexed.duplicates,
  };
}

function changedFields(before, after, fields) {
  const changed = {};
  for (const field of fields) {
    if (!Object.hasOwn(before, field) && !Object.hasOwn(after, field)) continue;
    if (!isDeepEqual(before[field], after[field])) changed[field] = { before: copy(before[field]), after: copy(after[field]) };
  }
  return changed;
}

function isDeepEqual(left, right) {
  if (Object.is(left, right)) return true;
  if (left === undefined || right === undefined || left === null || right === null || typeof left !== 'object' || typeof right !== 'object') return false;
  if (Array.isArray(left) !== Array.isArray(right)) return false;
  const leftKeys = Object.keys(left).sort();
  const rightKeys = Object.keys(right).sort();
  return leftKeys.length === rightKeys.length && leftKeys.every((key, index) =>
    key === rightKeys[index] && isDeepEqual(left[key], right[key]));
}

function orderOfUntouched(indexed, targetIds) {
  return [...indexed.byId.values()]
    .filter((element) => !targetIds.has(element.id) && !element.isDeleted)
    .sort((left, right) => {
      if (left.index < right.index) return -1;
      if (left.index > right.index) return 1;
      return left.id < right.id ? -1 : left.id > right.id ? 1 : 0;
    })
    .map((element) => element.id);
}

/** Compare two captured scenes by ID; this observes edits without interpreting transforms. */
export function compareSceneSelectionTransformSnapshots(beforeSnapshot, afterSnapshot) {
  const before = indexScene(beforeSnapshot.scene);
  const after = indexScene(afterSnapshot.scene);
  const targetIds = new Set(beforeSnapshot.targetIds);
  const missingTargets = beforeSnapshot.targetIds.filter((id) => !after.byId.has(id) || after.byId.get(id).isDeleted);
  const changedGeometry = [];
  const changedStyle = [];
  const changedGroupMembership = [];

  for (const [id, oldElement] of [...before.byId].sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0)) {
    const newElement = after.byId.get(id);
    if (!oldElement || !newElement || newElement.isDeleted) continue;
    const geometry = changedFields(oldElement, newElement, GEOMETRY_FIELDS);
    const style = changedFields(oldElement, newElement, STYLE_FIELDS);
    if (!targetIds.has(id) && Object.keys(geometry).length) changedGeometry.push({ id, fields: geometry });
    if (!targetIds.has(id) && Object.keys(style).length) changedStyle.push({ id, fields: style });
    if (!isDeepEqual(oldElement.groupIds ?? [], newElement.groupIds ?? [])) {
      changedGroupMembership.push({ id, before: copy(oldElement.groupIds ?? []), after: copy(newElement.groupIds ?? []) });
    }
  }

  const beforeOrder = orderOfUntouched(before, targetIds);
  const afterOrder = orderOfUntouched(after, targetIds);
  const beforeOrderSet = new Set(beforeOrder);
  const afterOrderSet = new Set(afterOrder);
  const commonBefore = beforeOrder.filter((id) => afterOrderSet.has(id));
  const commonAfter = afterOrder.filter((id) => beforeOrderSet.has(id));

  return {
    missingTargets,
    duplicateIds: {
      before: [...new Set([...beforeSnapshot.duplicateIds, ...before.duplicates])].sort(),
      after: [...new Set([...afterSnapshot.duplicateIds, ...after.duplicates])].sort(),
    },
    changedGeometry,
    changedStyle,
    changedGroupMembership,
    changedRelativeOrder: isDeepEqual(commonBefore, commonAfter) ? null : { before: commonBefore, after: commonAfter },
  };
}
