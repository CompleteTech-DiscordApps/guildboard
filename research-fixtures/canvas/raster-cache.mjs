const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

function requestDetails(input) {
  if (!isRecord(input)) throw new TypeError('raster request must be an object');
  const { boardId, elementId, contentVersion, width, height, scale } = input;
  if (typeof boardId !== 'string' || boardId.length === 0 ||
      typeof elementId !== 'string' || elementId.length === 0 ||
      !Number.isSafeInteger(contentVersion) || contentVersion < 0 ||
      !Number.isSafeInteger(width) || width <= 0 ||
      !Number.isSafeInteger(height) || height <= 0 ||
      typeof scale !== 'number' || !Number.isFinite(scale) || scale <= 0) {
    throw new TypeError('invalid raster request context, version, dimensions, or scale');
  }
  const pixels = width * height;
  const bytes = pixels * 4;
  if (!Number.isSafeInteger(pixels) || !Number.isSafeInteger(bytes)) {
    throw new RangeError('raster request byte size is unsafe');
  }
  return {
    boardId,
    key: JSON.stringify([boardId, elementId, contentVersion, width, height, scale]),
    bytes,
  };
}

/**
 * Bounded model of raster reuse. Entries retain only request keys and byte counts,
 * never raster or image data. It does not select production rendering policy.
 */
export class RasterCache {
  #byteBudget;
  #entries = new Map();
  #pending = new Map();
  #retired = new Set();
  #nextTicket = 1;
  #clock = 0;
  #bytesUsed = 0;
  #counts = this.#emptyCounts();

  constructor({ byteBudget } = {}) {
    if (!Number.isSafeInteger(byteBudget) || byteBudget < 0) {
      throw new RangeError('byte budget must be a nonnegative safe integer');
    }
    this.#byteBudget = byteBudget;
  }

  #emptyCounts() {
    return { hits: 0, misses: 0, replacements: 0, evictions: 0, oversized: 0, lateCompletions: 0 };
  }

  /** Return a metadata-only hit or a completion ticket for a miss. */
  request(input) {
    const details = requestDetails(input);
    const entry = this.#entries.get(details.key);
    if (entry) {
      this.#counts.hits += 1;
      entry.lastUsed = ++this.#clock;
      return { status: 'hit' };
    }
    this.#counts.misses += 1;
    const ticket = this.#nextTicket++;
    this.#pending.set(ticket, details);
    return { status: 'miss', ticket };
  }

  /** Mark a synthetic raster request complete and account for its estimated bytes. */
  complete(ticket) {
    if (!Number.isSafeInteger(ticket) || ticket <= 0) throw new TypeError('invalid raster ticket');
    const details = this.#pending.get(ticket);
    if (!details) {
      if (this.#retired.delete(ticket)) {
        this.#counts.lateCompletions += 1;
        return 'retired';
      }
      throw new TypeError('unknown or already completed raster ticket');
    }
    this.#pending.delete(ticket);
    if (details.bytes > this.#byteBudget) {
      this.#counts.oversized += 1;
      return 'oversized';
    }

    const previous = this.#entries.get(details.key);
    if (previous) {
      this.#bytesUsed -= previous.bytes;
      this.#counts.replacements += 1;
    }
    while (this.#bytesUsed + details.bytes > this.#byteBudget) this.#evictOldest();
    this.#entries.set(details.key, { bytes: details.bytes, lastUsed: ++this.#clock });
    this.#bytesUsed += details.bytes;
    return 'cached';
  }

  #evictOldest() {
    let oldestKey;
    let oldestUse = Infinity;
    for (const [key, entry] of this.#entries) {
      if (entry.lastUsed < oldestUse) {
        oldestKey = key;
        oldestUse = entry.lastUsed;
      }
    }
    if (oldestKey === undefined) throw new Error('cache accounting invariant failed');
    const entry = this.#entries.get(oldestKey);
    this.#entries.delete(oldestKey);
    this.#bytesUsed -= entry.bytes;
    this.#counts.evictions += 1;
  }

  /** Retire one board context, dropping entries and fencing its in-flight work. */
  resetContext(boardId) {
    if (typeof boardId !== 'string' || boardId.length === 0) return false;
    let changed = false;
    for (const [key, entry] of this.#entries) {
      if (JSON.parse(key)[0] === boardId) {
        this.#entries.delete(key);
        this.#bytesUsed -= entry.bytes;
        changed = true;
      }
    }
    for (const [ticket, details] of this.#pending) {
      if (details.boardId === boardId) {
        this.#pending.delete(ticket);
        this.#retired.add(ticket);
        changed = true;
      }
    }
    return changed;
  }

  /** Clear all accounting and retire all outstanding tickets. */
  clear() {
    for (const ticket of this.#pending.keys()) this.#retired.add(ticket);
    this.#entries.clear();
    this.#pending.clear();
    this.#bytesUsed = 0;
    this.#clock = 0;
    this.#counts = this.#emptyCounts();
  }

  stats() {
    return {
      ...this.#counts,
      entries: this.#entries.size,
      bytesUsed: this.#bytesUsed,
      byteBudget: this.#byteBudget,
    };
  }
}
