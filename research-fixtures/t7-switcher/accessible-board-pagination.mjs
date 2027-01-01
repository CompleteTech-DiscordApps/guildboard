/**
 * Report a focus target roughly one measured list viewport away.
 * Measure every visible board in list order using non-overlapping rows in
 * content coordinates. This function never reads or returns board titles.
 */
export function pageSwitcher(state, direction, layout) {
  const result = (reason, targetBoardId = null, scrollTop = layout?.scrollTop) => ({
    moved: reason === "moved",
    reason,
    targetBoardId,
    scrollTop: Number.isFinite(scrollTop) ? scrollTop : null,
  });

  if (!state?.readAvailable) return result("read-unavailable", null, null);
  if (!state.isOpen) return result("closed");
  if (direction !== -1 && direction !== 1) return result("invalid-direction");
  if (!layout || !Array.isArray(layout.options) || !Number.isFinite(layout.scrollTop)
      || !Number.isFinite(layout.viewportHeight) || layout.viewportHeight <= 0) {
    return result("missing-measurements");
  }
  if (layout.options.length < state.boards.length) return result("missing-measurements");
  if (layout.guildId !== state.guildId || layout.options.length > state.boards.length) {
    return result("stale-measurements");
  }

  for (let index = 0; index < state.boards.length; index += 1) {
    const option = layout.options[index];
    if (!option || option.id !== state.boards[index].id) return result("stale-measurements");
    if (typeof option.id !== "string" || option.id.length === 0
        || !Number.isFinite(option.top) || !Number.isFinite(option.bottom) || option.bottom <= option.top
        || (index > 0 && option.top < layout.options[index - 1].bottom)) {
      return result("invalid-measurements");
    }
  }

  const focusedIndex = state.boards.findIndex((board) => board.id === state.focusedBoardId);
  if (focusedIndex < 0) return result("focus-unmeasured");
  const viewportTop = layout.scrollTop;
  const viewportBottom = viewportTop + layout.viewportHeight;
  const candidates = [];
  for (let index = focusedIndex + direction; index >= 0 && index < state.boards.length; index += direction) {
    candidates.push(index);
  }
  if (candidates.length === 0) return result("page-boundary");

  // Prefer the first option clipped by the edge in the paging direction. It is
  // already the next option the user can partly see and must not be skipped.
  const edge = direction > 0 ? viewportBottom : viewportTop;
  const clipped = candidates.find((index) => {
    const option = layout.options[index];
    return option.top < edge && option.bottom > edge;
  });

  const focusedTop = layout.options[focusedIndex].top;
  const desiredTop = focusedTop + direction * layout.viewportHeight;
  const targetIndex = clipped ?? candidates.reduce((best, index) => {
    const distance = Math.abs(layout.options[index].top - desiredTop);
    const bestDistance = Math.abs(layout.options[best].top - desiredTop);
    return distance < bestDistance ? index : best;
  }, candidates[0]);
  const target = layout.options[targetIndex];

  let scrollTop = viewportTop;
  if (target.bottom - target.top > layout.viewportHeight) {
    // A taller-than-viewport option cannot be shown whole; align its leading
    // edge for Page Down and trailing edge for Page Up.
    scrollTop = direction > 0 ? target.top : target.bottom - layout.viewportHeight;
  } else if (target.top < viewportTop) {
    scrollTop = target.top;
  } else if (target.bottom > viewportBottom) {
    scrollTop = target.bottom - layout.viewportHeight;
  }

  return result("moved", state.boards[targetIndex].id, scrollTop);
}

// Apply only a move checked against this model and its current measurements.
export function applyPageFocus(state, direction, layout) {
  const { moved, targetBoardId } = pageSwitcher(state, direction, layout);
  return moved ? Object.freeze({ ...state, focusedBoardId: targetBoardId }) : state;
}
