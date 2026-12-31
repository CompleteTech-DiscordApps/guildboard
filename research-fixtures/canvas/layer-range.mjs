import { projectLayerSelection } from './layer-selection.mjs';

/**
 * Update a keyboard range selection against the current canonical scene.
 * `replace` establishes a new anchor; `additive` keeps the prior anchor and
 * retains identities that were selected outside the active range.
 */
export function updateLayerRangeSelection({ scene, previous = null, selectedIds: inputSelectedIds = [], boardId, activeId, mode }) {
  if (!Array.isArray(scene)) throw new TypeError('scene must be an array');
  if (!Array.isArray(inputSelectedIds) || inputSelectedIds.some((id) => typeof id !== 'string')) {
    throw new TypeError('selectedIds must be an array of strings');
  }
  if (typeof boardId !== 'string' || boardId.length === 0) {
    throw new TypeError('boardId must be a non-empty string');
  }
  if (activeId !== null && typeof activeId !== 'string') {
    throw new TypeError('activeId must be a string or null');
  }
  if (mode !== 'replace' && mode !== 'additive') {
    throw new RangeError('mode must be replace or additive');
  }
  if (previous !== null) {
    if (typeof previous !== 'object' || Array.isArray(previous)) {
      throw new TypeError('previous must be an object or null');
    }
    if (!Array.isArray(previous.selectedIds)) {
      throw new TypeError('previous.selectedIds must be an array');
    }
    if (!Array.isArray(previous.retainedIds)) {
      throw new TypeError('previous.retainedIds must be an array');
    }
  }

  const allLiveIds = scene
    .filter((element) => element && !element.isDeleted && typeof element.id === 'string')
    .map((element) => element.id);
  const order = projectLayerSelection(scene, allLiveIds).live;
  const live = new Set(order);
  const sameBoard = previous !== null && previous.boardId === boardId;
  const priorProjection = sameBoard
    ? projectLayerSelection(scene, previous.selectedIds)
    : { live: [], vanished: [] };
  const vanishedIds = [...priorProjection.vanished];
  const requestedIsLive = activeId !== null && live.has(activeId);
  if (activeId !== null && !requestedIsLive && !vanishedIds.includes(activeId)) {
    vanishedIds.push(activeId);
  }

  if (order.length === 0) {
    return {
      boardId,
      anchorId: null,
      activeId: null,
      selectedIds: [],
      retainedIds: [],
      vanishedIds: sortIds(vanishedIds),
      requiresFreshSelection: false,
    };
  }

  if (mode === 'replace' || !sameBoard) {
    const anchorId = requestedIsLive ? activeId : null;
    const retainedIds = mode === 'additive' && anchorId !== null
      ? projectLayerSelection(scene, inputSelectedIds).live
      : [];
    const selected = anchorId === null
      ? []
      : projectLayerSelection(scene, [...retainedIds, anchorId]).live;
    return {
      boardId,
      anchorId,
      activeId: anchorId,
      selectedIds: selected,
      retainedIds: [...retainedIds],
      vanishedIds: sortIds(vanishedIds),
      requiresFreshSelection: false,
    };
  }

  const anchorWasRemoved = previous.anchorId !== null && !live.has(previous.anchorId);
  if (anchorWasRemoved) {
    const anchorId = requestedIsLive ? activeId : null;
    return {
      boardId,
      anchorId,
      activeId: anchorId,
      selectedIds: anchorId === null ? [] : [anchorId],
      retainedIds: [],
      vanishedIds: sortIds([...vanishedIds, previous.anchorId]),
      requiresFreshSelection: true,
    };
  }

  const anchorId = previous.anchorId && live.has(previous.anchorId) ? previous.anchorId : null;
  if (anchorId === null || !requestedIsLive) {
    const selected = anchorId === null ? [] : priorProjection.live;
    const retained = projectLayerSelection(scene, previous.retainedIds).live;
    return {
      boardId,
      anchorId,
      activeId: null,
      selectedIds: projectLayerSelection(scene, selected).live,
      retainedIds: retained,
      vanishedIds: sortIds(vanishedIds),
      requiresFreshSelection: false,
    };
  }

  const anchorIndex = order.indexOf(anchorId);
  const activeIndex = order.indexOf(activeId);
  const rangeIds = order.slice(Math.min(anchorIndex, activeIndex), Math.max(anchorIndex, activeIndex) + 1);
  const retainedIds = projectLayerSelection(scene, previous.retainedIds).live;
  const selectedIds = projectLayerSelection(scene, [...retainedIds, ...rangeIds]).live;
  return {
    boardId,
    anchorId,
    activeId,
    selectedIds,
    retainedIds: [...retainedIds],
    vanishedIds: sortIds(vanishedIds),
    requiresFreshSelection: false,
  };
}

function sortIds(ids) {
  return [...new Set(ids)].sort((left, right) => (left < right ? -1 : left > right ? 1 : 0));
}
