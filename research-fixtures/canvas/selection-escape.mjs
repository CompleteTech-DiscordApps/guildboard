import { projectLayerSelection } from './layer-selection.mjs';

const compareIds = (left, right) => (left < right ? -1 : left > right ? 1 : 0);
const samePath = (left, right) => left.length === right.length && left.every((id, i) => id === right[i]);
const startsWithPath = (path, prefix) => prefix.length <= path.length && prefix.every((id, i) => path[i] === id);

function validateScene(scene) {
  if (!Array.isArray(scene)) throw new TypeError('scene must be an array');
  const elements = new Map();
  const parents = new Map();
  for (const element of scene) {
    if (!element || typeof element.id !== 'string' || !Array.isArray(element.groupIds)) {
      throw new TypeError('each layer needs a string ID and groupIds array');
    }
    if (elements.has(element.id)) throw new TypeError('scene IDs must be unique');
    elements.set(element.id, element);
    const seen = new Set();
    for (let i = 0; i < element.groupIds.length; i += 1) {
      const groupId = element.groupIds[i];
      if (typeof groupId !== 'string') throw new TypeError('group IDs must be strings');
      if (groupId === element.id || seen.has(groupId)) throw new TypeError('group ancestry cycle');
      seen.add(groupId);
      const parentPath = element.groupIds.slice(0, i);
      const previous = parents.get(groupId);
      if (previous && !samePath(previous, parentPath)) {
        throw new TypeError('group ancestry must have one parent path');
      }
      parents.set(groupId, parentPath);
    }
  }
  for (const groupId of parents.keys()) {
    if (elements.has(groupId)) throw new TypeError('group and element IDs must not overlap');
  }
  return { elements, parents };
}

function project(scene, selectedIds, activePath) {
  if (!Array.isArray(activePath) || activePath.some(groupId => typeof groupId !== 'string')) {
    throw new TypeError('activePath must be an array of group IDs');
  }
  const { parents } = validateScene(scene);
  const liveGroupIds = new Set(parents.keys());
  let path = [];
  for (const groupId of activePath) {
    if (!liveGroupIds.has(groupId) || !startsWithPath(parents.get(groupId), path)) break;
    path = [...path, groupId];
  }

  const siblingIds = scene
    .filter(element => !element.isDeleted && samePath(element.groupIds, path))
    .map(element => element.id);
  const projected = projectLayerSelection(scene, selectedIds);
  const siblingSet = new Set(siblingIds);
  const selected = projected.live.filter(id => siblingSet.has(id));
  const nextGroups = [...new Set(scene
    .filter(element => !element.isDeleted && startsWithPath(element.groupIds, path) && element.groupIds.length > path.length)
    .map(element => element.groupIds[path.length]))];
  nextGroups.sort((a, b) => {
    const first = scene.find(element => !element.isDeleted && startsWithPath(element.groupIds, path) && element.groupIds[path.length] === a);
    const second = scene.find(element => !element.isDeleted && startsWithPath(element.groupIds, path) && element.groupIds[path.length] === b);
    if (first.index < second.index) return -1;
    if (first.index > second.index) return 1;
    return compareIds(a, b);
  });

  return {
    path,
    breadcrumb: [...path],
    siblings: siblingIds,
    groups: nextGroups,
    requested: projected.live,
    selected,
    vanished: projected.vanished,
  };
}

/** Project selected identities into the siblings containing hitId. */
export function projectGroupSelection(scene, selectedIds, hitId) {
  if (!Array.isArray(selectedIds)) throw new TypeError('selectedIds must be an array');
  if (typeof hitId !== 'string') throw new TypeError('hitId must be a string');
  const { elements } = validateScene(scene);
  const hit = elements.get(hitId);
  if (!hit || hit.isDeleted) throw new RangeError('hit element is not live in scene');
  return project(scene, selectedIds, hit.groupIds);
}

/** Enter an immediate child group from a current projection. */
export function enterSelectionGroup(scene, selection, groupId) {
  if (!selection || !Array.isArray(selection.path) || !Array.isArray(selection.groups)) {
    throw new TypeError('selection must be a group projection');
  }
  if (typeof groupId !== 'string' || !selection.groups.includes(groupId)) {
    throw new RangeError('group is not an immediate child of the active depth');
  }
  return project(scene, selection.requested ?? selection.selected, [...selection.path, groupId]);
}

/** Return to the parent depth while retaining only still-live selected identities. */
export function exitSelectionGroup(scene, selection) {
  if (!selection || !Array.isArray(selection.path)) {
    throw new TypeError('selection must be a group projection');
  }
  return project(scene, selection.requested ?? selection.selected, selection.path.slice(0, -1));
}
