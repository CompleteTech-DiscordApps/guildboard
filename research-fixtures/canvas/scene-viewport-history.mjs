function viewportSnapshot(value) {
  if (value === null || typeof value !== 'object') {
    throw new RangeError('viewport must contain finite scroll and zoom values');
  }
  const {scrollX, scrollY, zoom} = value;
  if (typeof scrollX !== 'number' || !Number.isFinite(scrollX) ||
      typeof scrollY !== 'number' || !Number.isFinite(scrollY) ||
      typeof zoom !== 'number' || !Number.isFinite(zoom) || zoom <= 0) {
    throw new RangeError('viewport must contain finite scroll values and a positive zoom');
  }
  return {scrollX, scrollY, zoom};
}

function cloneViewport(value) {
  return {scrollX: value.scrollX, scrollY: value.scrollY, zoom: value.zoom};
}

function sameViewport(left, right) {
  return left.scrollX === right.scrollX && left.scrollY === right.scrollY && left.zoom === right.zoom;
}

/**
 * Bounded, in-memory camera history for a local viewport experiment.
 * It is independent of document undo, presentation synchronization and bookmarks.
 */
export class SceneViewportHistory {
  #capacity;
  #boards = new Map();
  #activeBoardId = null;
  #gesture = null;
  #nextGestureId = 1;

  constructor({capacity = 50} = {}) {
    if (!Number.isSafeInteger(capacity) || capacity < 1) {
      throw new RangeError('capacity must be a positive safe integer');
    }
    this.#capacity = capacity;
  }

  /** Select a synthetic board, initializing its first camera only once. */
  selectBoard(boardId, initialViewport) {
    if (typeof boardId !== 'string' || boardId.length === 0) {
      throw new RangeError('boardId must be a nonempty string');
    }
    if (initialViewport !== undefined) viewportSnapshot(initialViewport);
    if (!this.#boards.has(boardId) && initialViewport === undefined) {
      throw new RangeError('initialViewport is required for a new board');
    }
    if (this.#gesture) this.#cancelActiveGesture();
    this.#activeBoardId = boardId;
    if (!this.#boards.has(boardId)) {
      const initial = viewportSnapshot(initialViewport);
      this.#boards.set(boardId, {entries: [initial], index: 0, current: cloneViewport(initial)});
    }
    return this.snapshot();
  }

  /** Start one explicit pan or zoom gesture; a new gesture interrupts any prior one. */
  beginGesture({kind = 'viewport'} = {}) {
    if (!this.#activeBoardId) throw new Error('select a board before starting a gesture');
    if (typeof kind !== 'string' || kind.length === 0) throw new RangeError('kind must be a nonempty string');
    if (this.#gesture) this.#cancelActiveGesture();
    const state = this.#activeState();
    const gesture = {
      id: this.#nextGestureId++,
      boardId: this.#activeBoardId,
      kind,
      start: cloneViewport(state.current),
    };
    this.#gesture = gesture;
    return {id: gesture.id, boardId: gesture.boardId};
  }

  /** Apply an intermediate camera value without adding a history entry. */
  updateGesture(token, viewport) {
    const next = viewportSnapshot(viewport);
    if (!this.#matchesGesture(token)) return null;
    this.#activeState().current = cloneViewport(next);
    return this.snapshot();
  }

  /** Commit the gesture's final camera as at most one history entry. */
  completeGesture(token, viewport) {
    const next = viewport === undefined ? null : viewportSnapshot(viewport);
    if (!this.#matchesGesture(token)) return null;
    const gesture = this.#gesture;
    const state = this.#activeState();
    if (next) state.current = cloneViewport(next);
    this.#gesture = null;
    if (!sameViewport(gesture.start, state.current)) {
      state.entries.splice(state.index + 1);
      state.entries.push(cloneViewport(state.current));
      if (state.entries.length > this.#capacity + 1) state.entries.shift();
      state.index = state.entries.length - 1;
    } else {
      state.current = cloneViewport(gesture.start);
    }
    return this.snapshot();
  }

  /** Restore the camera from gesture start without changing the history cursor. */
  cancelGesture(token) {
    if (!this.#matchesGesture(token)) return null;
    this.#cancelActiveGesture();
    return this.snapshot();
  }

  undo() {
    if (!this.#activeBoardId) return null;
    if (this.#gesture) this.#cancelActiveGesture();
    const state = this.#activeState();
    if (state.index === 0) return null;
    state.index -= 1;
    state.current = cloneViewport(state.entries[state.index]);
    return this.snapshot();
  }

  redo() {
    if (!this.#activeBoardId) return null;
    if (this.#gesture) this.#cancelActiveGesture();
    const state = this.#activeState();
    if (state.index >= state.entries.length - 1) return null;
    state.index += 1;
    state.current = cloneViewport(state.entries[state.index]);
    return this.snapshot();
  }

  snapshot() {
    if (!this.#activeBoardId) return null;
    const state = this.#activeState();
    return {
      boardId: this.#activeBoardId,
      viewport: cloneViewport(state.current),
      canUndo: state.index > 0,
      canRedo: state.index < state.entries.length - 1,
    };
  }

  #activeState() {
    return this.#boards.get(this.#activeBoardId);
  }

  #matchesGesture(token) {
    return token !== null && typeof token === 'object' && this.#gesture !== null &&
      token.id === this.#gesture.id && token.boardId === this.#gesture.boardId &&
      this.#activeBoardId === this.#gesture.boardId;
  }

  #cancelActiveGesture() {
    const state = this.#boards.get(this.#gesture.boardId);
    state.current = cloneViewport(this.#gesture.start);
    this.#gesture = null;
  }
}
