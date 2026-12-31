function finite(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function validBounds(bounds) {
  if (bounds === null || typeof bounds !== 'object' || Array.isArray(bounds) ||
      !finite(bounds.x) || !finite(bounds.y) || !finite(bounds.width) || !finite(bounds.height) ||
      bounds.width < 0 || bounds.height < 0) return false;
  return Number.isFinite(bounds.x + bounds.width) && Number.isFinite(bounds.y + bounds.height);
}

function cellsFor(bounds, cellSize, limit) {
  const left = Math.floor(bounds.x / cellSize);
  const top = Math.floor(bounds.y / cellSize);
  const right = Math.floor((bounds.x + bounds.width) / cellSize);
  const bottom = Math.floor((bounds.y + bounds.height) / cellSize);
  const columns = right - left + 1;
  const rows = bottom - top + 1;
  if (![left, top, right, bottom, columns, rows].every(Number.isSafeInteger) ||
      columns <= 0 || rows <= 0 || columns > limit || rows > limit || columns * rows > limit) return null;
  const keys = [];
  for (let row = top; row <= bottom; row++) {
    for (let column = left; column <= right; column++) keys.push(`${column},${row}`);
  }
  return keys;
}

function validQuery(rect) {
  return rect !== null && typeof rect === 'object' && !Array.isArray(rect) &&
    finite(rect.x) && finite(rect.y) && finite(rect.width) && finite(rect.height) &&
    rect.width >= 0 && rect.height >= 0 &&
    Number.isFinite(rect.x + rect.width) && Number.isFinite(rect.y + rect.height);
}

/**
 * Incremental broad-phase index for finite scene-space AABBs.
 * Large entries live in a bounded overflow set instead of being copied into
 * every grid cell they cross. Queries return deterministic conservative IDs.
 */
export class WindowIndex {
  #cellSize;
  #maxCellsPerEntry;
  #entries = new Map();
  #cells = new Map();
  #overflow = new Set();

  constructor({cellSize = 128, maxCellsPerEntry = 256} = {}) {
    if (!finite(cellSize) || cellSize <= 0 || !Number.isSafeInteger(maxCellsPerEntry) || maxCellsPerEntry < 1) {
      throw new TypeError('invalid index options');
    }
    this.#cellSize = cellSize;
    this.#maxCellsPerEntry = maxCellsPerEntry;
  }

  get size() {
    return this.#entries.size;
  }

  /** Apply all inserts, replacements, and removals after validating the batch. */
  applyBatch(updates) {
    if (!Array.isArray(updates)) throw new TypeError('updates must be an array');
    // Array.prototype.map skips holes, so use Array.from to validate every
    // position before the mutation loop begins.
    const validated = Array.from(updates, update => {
      if (update === null || typeof update !== 'object' || Array.isArray(update) ||
          !Object.hasOwn(update, 'id') || !Object.hasOwn(update, 'bounds') ||
          Object.keys(update).length !== 2 || typeof update.id !== 'string' || update.id.length === 0 ||
          (update.bounds !== null && !validBounds(update.bounds))) {
        throw new TypeError('invalid index update');
      }
      return {id: update.id, bounds: update.bounds === null ? null : {
        x: update.bounds.x, y: update.bounds.y,
        width: update.bounds.width, height: update.bounds.height,
      }};
    });

    for (const {id, bounds} of validated) {
      this.#remove(id);
      if (bounds !== null) this.#insert(id, bounds);
    }
    return this.size;
  }

  /** Remove every entry and its cell memberships. */
  reset() {
    this.#entries.clear();
    this.#cells.clear();
    this.#overflow.clear();
  }

  query(rect) {
    return this.queryWithStats(rect).ids;
  }

  /** Return candidates plus the number of distinct indexed IDs examined. */
  queryWithStats(rect) {
    if (!validQuery(rect)) throw new TypeError('invalid query rectangle');
    if (this.#entries.size === 0) return {ids: [], examined: 0};
    const cellKeys = cellsFor(rect, this.#cellSize, this.#maxCellsPerEntry);
    const candidates = new Set(this.#overflow);
    if (cellKeys === null) {
      for (const id of this.#entries.keys()) candidates.add(id);
    } else {
      for (const key of cellKeys) {
        for (const id of this.#cells.get(key) ?? []) candidates.add(id);
      }
    }
    return {ids: [...candidates].sort(), examined: candidates.size};
  }

  #insert(id, bounds) {
    const cells = cellsFor(bounds, this.#cellSize, this.#maxCellsPerEntry);
    this.#entries.set(id, {bounds, cells});
    if (cells === null) {
      this.#overflow.add(id);
      return;
    }
    for (const key of cells) {
      let members = this.#cells.get(key);
      if (!members) this.#cells.set(key, members = new Set());
      members.add(id);
    }
  }

  #remove(id) {
    const entry = this.#entries.get(id);
    if (!entry) return;
    this.#entries.delete(id);
    if (entry.cells === null) {
      this.#overflow.delete(id);
      return;
    }
    for (const key of entry.cells) {
      const members = this.#cells.get(key);
      members.delete(id);
      if (members.size === 0) this.#cells.delete(key);
    }
  }
}
