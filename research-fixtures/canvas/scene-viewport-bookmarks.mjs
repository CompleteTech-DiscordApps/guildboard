function finite(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function positive(value) {
  return finite(value) && value > 0;
}

function validRect(rect) {
  return rect !== null && typeof rect === 'object' &&
    finite(rect.x) && finite(rect.y) && positive(rect.width) && positive(rect.height);
}

function validPoint(point) {
  return point !== null && typeof point === 'object' && finite(point.x) && finite(point.y);
}

function validScope(boardId, lineageId) {
  return typeof boardId === 'string' && boardId.length > 0 &&
    typeof lineageId === 'string' && lineageId.length > 0;
}

function scopeKey(boardId, lineageId) {
  return JSON.stringify([boardId, lineageId]);
}

/**
 * Keeps viewer camera bookmarks in memory for one synthetic board lineage.
 * The scroll convention matches viewport-roundtrip.mjs:
 * client = editorOffset + (scene + scroll) * zoom.
 */
export class SceneViewportBookmarks {
  #bookmarks = new Map();

  /** Capture an explicit scene point at a normalized place in the usable viewport. */
  capture(input = {}) {
    if (input === null || typeof input !== 'object') return null;
    const {boardId, lineageId, sceneAnchor, usableViewport, editorOffset, viewport} = input;
    if (!validScope(boardId, lineageId) || !validPoint(sceneAnchor) ||
        !validRect(usableViewport) || !validPoint(editorOffset) ||
        viewport === null || typeof viewport !== 'object' || !positive(viewport.zoom) ||
        !finite(viewport.scrollX) || !finite(viewport.scrollY)) return null;

    const anchorClient = {
      x: editorOffset.x + (sceneAnchor.x + viewport.scrollX) * viewport.zoom,
      y: editorOffset.y + (sceneAnchor.y + viewport.scrollY) * viewport.zoom,
    };
    const bookmark = {
      sceneAnchor: {x: sceneAnchor.x, y: sceneAnchor.y},
      normalizedPosition: {
        x: (anchorClient.x - usableViewport.x) / usableViewport.width,
        y: (anchorClient.y - usableViewport.y) / usableViewport.height,
      },
      zoom: viewport.zoom,
    };
    if (!finite(bookmark.normalizedPosition.x) || !finite(bookmark.normalizedPosition.y) ||
        bookmark.normalizedPosition.x < 0 || bookmark.normalizedPosition.x > 1 ||
        bookmark.normalizedPosition.y < 0 || bookmark.normalizedPosition.y > 1) return null;
    this.#bookmarks.set(scopeKey(boardId, lineageId), bookmark);
    return structuredClone(bookmark);
  }

  /** Reconstruct the camera for the supplied current usable viewport dimensions. */
  restore(input = {}) {
    if (input === null || typeof input !== 'object') return null;
    const {boardId, lineageId, usableViewport, editorOffset} = input;
    if (!validScope(boardId, lineageId) || !validRect(usableViewport) || !validPoint(editorOffset)) return null;
    const bookmark = this.#bookmarks.get(scopeKey(boardId, lineageId));
    if (!bookmark) return null;
    const anchorClient = {
      x: usableViewport.x + bookmark.normalizedPosition.x * usableViewport.width,
      y: usableViewport.y + bookmark.normalizedPosition.y * usableViewport.height,
    };
    const result = {
      scrollX: (anchorClient.x - editorOffset.x) / bookmark.zoom - bookmark.sceneAnchor.x,
      scrollY: (anchorClient.y - editorOffset.y) / bookmark.zoom - bookmark.sceneAnchor.y,
      zoom: bookmark.zoom,
    };
    if (!finite(result.scrollX) || !finite(result.scrollY)) return null;
    return result;
  }

  /** Access loss invalidates every lineage bookmark for that board. */
  discardOnAccessLoss(boardId) {
    if (typeof boardId !== 'string' || boardId.length === 0) return false;
    let discarded = false;
    for (const key of this.#bookmarks.keys()) {
      if (JSON.parse(key)[0] === boardId) discarded = this.#bookmarks.delete(key) || discarded;
    }
    return discarded;
  }

  /** A document restore retires the previous lineage's local camera state. */
  discardOtherLineages(boardId, activeLineageId) {
    if (!validScope(boardId, activeLineageId)) return false;
    let discarded = false;
    for (const key of this.#bookmarks.keys()) {
      const [savedBoardId, savedLineageId] = JSON.parse(key);
      if (savedBoardId === boardId && savedLineageId !== activeLineageId) {
        discarded = this.#bookmarks.delete(key) || discarded;
      }
    }
    return discarded;
  }
}
