import {SceneViewportBookmarks} from './scene-viewport-bookmarks.mjs';

function nonempty(value) {
  return typeof value === 'string' && value.length > 0;
}

function validContext(context) {
  return context !== null && typeof context === 'object' &&
    nonempty(context.guildId) && nonempty(context.boardId) && nonempty(context.lineageId) &&
    nonempty(context.viewerId) && nonempty(context.sessionId) && Number.isSafeInteger(context.generation);
}

function viewerKey(context) {
  return JSON.stringify([context.guildId, context.boardId, context.lineageId,
    context.viewerId, context.sessionId]);
}

/**
 * In-memory fixture for viewer camera state. Each operation is bound to the
 * latest activation handle for a verified viewer context; a handle from an
 * earlier visit cannot become valid again after switching away and back.
 */
export class ScopedSceneViewportBookmarks {
  #verifyContext;
  #viewers = new Map();
  #bookmarks = new Map();
  #issuedHandles = new Map();
  #generation = 0;

  constructor({verifyContext} = {}) {
    if (typeof verifyContext !== 'function') throw new TypeError('verifyContext must be a function');
    this.#verifyContext = verifyContext;
  }

  /** Activate a verified context and return its generation-bound handle. */
  activate(context) {
    if (!this.#isVerified(context)) return null;
    let viewer = this.#viewers.get(context.viewerId);
    if (viewer && viewer.sessionId !== context.sessionId) {
      this.disposeViewer(context.viewerId, viewer.sessionId);
      viewer = undefined;
    }
    if (!viewer) viewer = {sessionId: context.sessionId};
    this.#generation += 1;
    viewer.generation = this.#generation;
    viewer.activeScope = {guildId: context.guildId, boardId: context.boardId, lineageId: context.lineageId};
    this.#viewers.set(context.viewerId, viewer);
    const handle = Object.freeze({...context, generation: viewer.generation});
    this.#issuedHandles.set(viewer.generation, handle);
    return handle;
  }

  /** Capture only for the current verified context generation. */
  capture({context, ...camera} = {}) {
    if (!this.#isCurrent(context)) return null;
    const key = viewerKey(context);
    let bookmarks = this.#bookmarks.get(key);
    if (!bookmarks) {
      bookmarks = new SceneViewportBookmarks();
      this.#bookmarks.set(key, bookmarks);
    }
    return bookmarks.capture({...camera, boardId: context.boardId, lineageId: context.lineageId});
  }

  /** Restore only from the current verified context generation. */
  restore({context, ...viewport} = {}) {
    if (!this.#isCurrent(context)) return null;
    return this.#bookmarks.get(viewerKey(context))?.restore({
      ...viewport, boardId: context.boardId, lineageId: context.lineageId,
    }) ?? null;
  }

  /** Remove every lineage for the exact board and viewer after access loss. */
  discardOnAccessLoss(context) {
    if (!validContext(context) || this.#viewers.get(context.viewerId)?.sessionId !== context.sessionId ||
        !this.#isIssued(context)) return false;
    return this.#discardWhere(saved => saved.guildId === context.guildId &&
      saved.boardId === context.boardId && saved.viewerId === context.viewerId &&
      saved.sessionId === context.sessionId);
  }

  /** Retire only other lineages for the exact verified board and viewer. */
  discardOtherLineages(context, activeLineageId) {
    if (!this.#isCurrent(context) || activeLineageId !== context.lineageId) return false;
    return this.#discardWhere(saved => saved.guildId === context.guildId &&
      saved.boardId === context.boardId && saved.viewerId === context.viewerId &&
      saved.sessionId === context.sessionId && saved.lineageId !== activeLineageId);
  }

  /** Dispose all retained cameras on logout; stale logout cannot clear a new session. */
  disposeViewer(viewerId, sessionId) {
    if (!nonempty(viewerId)) return false;
    const viewer = this.#viewers.get(viewerId);
    if (!viewer || (sessionId !== undefined && viewer.sessionId !== sessionId)) return false;
    this.#viewers.delete(viewerId);
    for (const [generation, handle] of this.#issuedHandles) {
      if (handle.viewerId === viewerId && handle.sessionId === viewer.sessionId) this.#issuedHandles.delete(generation);
    }
    return this.#discardWhere(saved => saved.viewerId === viewerId && saved.sessionId === viewer.sessionId);
  }

  #isVerified(context) {
    return context !== null && typeof context === 'object' &&
      nonempty(context.guildId) && nonempty(context.boardId) && nonempty(context.lineageId) &&
      nonempty(context.viewerId) && nonempty(context.sessionId) && this.#verifyContext(context) === true;
  }

  #isCurrent(context, verify = true) {
    if (!validContext(context)) return false;
    const viewer = this.#viewers.get(context.viewerId);
    return viewer?.sessionId === context.sessionId && viewer.generation === context.generation &&
      viewer.activeScope?.guildId === context.guildId && viewer.activeScope?.boardId === context.boardId &&
      viewer.activeScope?.lineageId === context.lineageId &&
      (!verify || this.#verifyContext(context) === true);
  }

  #isIssued(context) {
    const issued = this.#issuedHandles.get(context.generation);
    return issued?.guildId === context.guildId && issued?.boardId === context.boardId &&
      issued?.lineageId === context.lineageId && issued?.viewerId === context.viewerId &&
      issued?.sessionId === context.sessionId;
  }

  #discardWhere(predicate) {
    let discarded = false;
    for (const key of this.#bookmarks.keys()) {
      const [guildId, boardId, lineageId, viewerId, sessionId] = JSON.parse(key);
      if (predicate({guildId, boardId, lineageId, viewerId, sessionId})) {
        discarded = this.#bookmarks.delete(key) || discarded;
      }
    }
    return discarded;
  }
}
