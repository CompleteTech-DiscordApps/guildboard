/**
 * Project a selected ID set onto an already validated canonical scene (schema v1).
 * Live IDs follow the scene's display order; vanished IDs are reported in ID order.
 * Group membership is data only here: this helper does not expand selections.
 */
export function projectLayerSelection(scene, selectedIds) {
  if (!Array.isArray(scene) || !Array.isArray(selectedIds)) {
    throw new TypeError('scene and selectedIds must be arrays');
  }
  for (const id of selectedIds) {
    if (typeof id !== 'string') throw new TypeError('selected IDs must be strings');
  }

  const requested = new Set(selectedIds);
  const liveById = new Map();
  for (const element of scene) {
    if (!element.isDeleted && requested.has(element.id)) {
      liveById.set(element.id, element.index);
    }
  }

  const live = [...liveById]
    .sort(([leftId, leftIndex], [rightId, rightIndex]) => {
      if (leftIndex < rightIndex) return -1;
      if (leftIndex > rightIndex) return 1;
      return leftId < rightId ? -1 : leftId > rightId ? 1 : 0;
    })
    .map(([id]) => id);
  const vanished = [...requested]
    .filter((id) => !liveById.has(id))
    .sort((leftId, rightId) => (leftId < rightId ? -1 : leftId > rightId ? 1 : 0));

  return { live, vanished };
}
