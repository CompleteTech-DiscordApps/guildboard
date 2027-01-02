import { projectLayerSelection } from './layer-selection.mjs';

const DEFAULT_LIMIT = 50;

function normalizeIds(ids) {
  if (!Array.isArray(ids) || ids.some((id) => typeof id !== 'string')) {
    throw new TypeError('selectedIds must be an array of strings');
  }
  return [...new Set(ids)];
}

function equivalent(left, right) {
  if (left.length !== right.length) return false;
  const rightSet = new Set(right);
  return left.every((id) => rightSet.has(id));
}

/** Detached, in-memory selection navigation for one board/access context. */
export class SelectionHistory {
  constructor({ limit = DEFAULT_LIMIT } = {}) {
    if (!Number.isSafeInteger(limit) || limit < 1) throw new RangeError('limit must be a positive safe integer');
    this.limit = limit;
    this.entries = [];
    this.cursor = -1;
    this.boardId = undefined;
    this.accessContext = undefined;
    this.scene = undefined;
  }

  refresh({ boardId, accessContext, scene }) {
    if (typeof boardId !== 'string' || boardId.length === 0) throw new TypeError('boardId must be a non-empty string');
    if (!Array.isArray(scene)) throw new TypeError('scene must be an array');
    if (this.boardId !== boardId || !Object.is(this.accessContext, accessContext)) {
      this.entries = [];
      this.cursor = -1;
      this.boardId = boardId;
      this.accessContext = accessContext;
    }
    this.scene = scene;
    this.#prune();
    return this.current();
  }

  record(selectedIds) {
    this.#requireScene();
    const snapshot = projectLayerSelection(this.scene, normalizeIds(selectedIds)).live;
    this.#prune();
    if (this.cursor >= 0 && equivalent(this.entries[this.cursor], snapshot)) return this.current();
    this.entries = this.entries.slice(0, this.cursor + 1);
    this.entries.push(snapshot);
    if (this.entries.length > this.limit) this.entries.shift();
    this.cursor = this.entries.length - 1;
    return this.current();
  }

  back() {
    this.#requireScene();
    this.#prune();
    if (this.cursor > 0) this.cursor -= 1;
    return this.current();
  }

  forward() {
    this.#requireScene();
    this.#prune();
    if (this.cursor >= 0 && this.cursor < this.entries.length - 1) this.cursor += 1;
    return this.current();
  }

  current() {
    this.#requireScene();
    this.#prune();
    return this.cursor < 0 ? [] : projectLayerSelection(this.scene, this.entries[this.cursor]).live;
  }

  #requireScene() {
    if (!Array.isArray(this.scene)) throw new Error('refresh must establish a scene before navigation');
  }

  #prune() {
    const projected = this.entries.map((ids) => projectLayerSelection(this.scene, ids).live);
    const oldCursor = this.cursor;
    const next = [];
    let nextCursor = -1;
    for (let index = 0; index < projected.length; index += 1) {
      const ids = projected[index];
      if (next.length > 0 && equivalent(next[next.length - 1], ids)) {
        if (index === oldCursor) nextCursor = next.length - 1;
      } else {
        if (index === oldCursor) nextCursor = next.length;
        next.push(ids);
      }
    }
    this.entries = next;
    this.cursor = nextCursor;
    if (this.cursor < 0 && next.length > 0 && oldCursor >= 0) this.cursor = Math.min(oldCursor, next.length - 1);
  }
}
