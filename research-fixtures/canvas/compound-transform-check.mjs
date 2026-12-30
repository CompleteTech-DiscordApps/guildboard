import {isDeepStrictEqual} from 'node:util';

function snapshotById(scene, label) {
  if (!Array.isArray(scene)) throw new TypeError(`${label} must be an array`);
  const byId = new Map();
  for (const element of scene) {
    if (!element || typeof element !== 'object' || Array.isArray(element)
        || typeof element.id !== 'string' || element.id.length === 0) {
      throw new TypeError(`${label} elements need a non-empty string ID`);
    }
    if (byId.has(element.id)) throw new TypeError(`${label} has duplicate ID ${element.id}`);
    for (const key of ['x', 'y', 'width', 'height']) {
      if (!Number.isSafeInteger(element[key])) throw new TypeError(`${label} ${element.id} ${key} must be a safe integer`);
    }
    if (typeof element.isDeleted !== 'boolean') {
      throw new TypeError(`${label} ${element.id} isDeleted must be boolean`);
    }
    byId.set(element.id, element);
  }
  return byId;
}

/** Compare synthetic before/after scenes for one requested group translation. */
export function checkCompoundTransform({before, after, selected, dx, dy}) {
  if (!Number.isSafeInteger(dx) || !Number.isSafeInteger(dy)) {
    throw new TypeError('dx and dy must be safe integers');
  }
  if (!Array.isArray(selected) || selected.some(id => typeof id !== 'string' || id.length === 0)) {
    throw new TypeError('selected must contain non-empty string IDs');
  }

  const beforeById = snapshotById(before, 'before');
  const afterById = snapshotById(after, 'after');
  const selectedIds = [];
  const seen = new Set();
  const duplicateSelections = [];
  for (const id of selected) {
    if (seen.has(id)) duplicateSelections.push(id);
    else { seen.add(id); selectedIds.push(id); }
  }

  const missingMembers = selectedIds.filter(id => !beforeById.has(id) || !afterById.has(id));
  const movedMembers = [];
  const notMovedMembers = [];
  const invalidSelectedEdits = [];
  for (const id of selectedIds) {
    const oldElement = beforeById.get(id);
    const newElement = afterById.get(id);
    if (!oldElement || !newElement) continue;
    if (oldElement.isDeleted || newElement.isDeleted) {
      invalidSelectedEdits.push(id);
      continue;
    }
    const expected = {...oldElement, x: oldElement.x + dx, y: oldElement.y + dy};
    if (isDeepStrictEqual(newElement, expected)) movedMembers.push(id);
    else {
      if (newElement.x === oldElement.x && newElement.y === oldElement.y) notMovedMembers.push(id);
      invalidSelectedEdits.push(id);
    }
  }

  const selectedSet = new Set(selectedIds);
  const peerIds = new Set([...beforeById.keys(), ...afterById.keys()]);
  const unintendedPeerEdits = [...peerIds]
    .filter(id => !selectedSet.has(id) && !isDeepStrictEqual(beforeById.get(id), afterById.get(id)))
    .sort();
  const partialMovement = missingMembers.length === 0
    && movedMembers.length > 0 && movedMembers.length < selectedIds.length;
  const ok = selectedIds.length > 0
    && duplicateSelections.length === 0
    && missingMembers.length === 0
    && invalidSelectedEdits.length === 0
    && unintendedPeerEdits.length === 0;

  return {ok, partialMovement, movedMembers, notMovedMembers, missingMembers,
    duplicateSelections, invalidSelectedEdits, unintendedPeerEdits};
}
