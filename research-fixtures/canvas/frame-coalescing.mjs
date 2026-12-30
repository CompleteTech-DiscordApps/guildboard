function positiveInteger(value) {
  return Number.isSafeInteger(value) && value > 0;
}

function validViewport(viewport) {
  return viewport !== null && typeof viewport === 'object' &&
    ['x', 'y', 'width', 'height'].every(key => Number.isFinite(viewport[key])) &&
    viewport.width > 0 && viewport.height > 0;
}

function validRegion(region) {
  return validViewport(region);
}

function freezeDeep(value, seen = new WeakSet()) {
  if (value === null || typeof value !== 'object' || seen.has(value)) return value;
  seen.add(value);
  for (const child of Object.values(value)) freezeDeep(child, seen);
  return Object.freeze(value);
}

function immutableCopy(value) {
  return freezeDeep(structuredClone(value));
}

function touches(a, b) {
  return a.x <= b.x + b.width && b.x <= a.x + a.width &&
    a.y <= b.y + b.height && b.y <= a.y + a.height;
}

function union(a, b) {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  const right = Math.max(a.x + a.width, b.x + b.width);
  const bottom = Math.max(a.y + a.height, b.y + b.height);
  return {x, y, width: right - x, height: bottom - y};
}

function mergeRegions(regions) {
  const merged = [];
  for (const source of regions) {
    if (!validRegion(source)) throw new TypeError('dirty regions must be finite positive rectangles');
    let next = {...source};
    for (let index = 0; index < merged.length;) {
      if (touches(next, merged[index])) {
        next = union(next, merged[index]);
        merged.splice(index, 1);
        index = 0;
      } else index++;
    }
    merged.push(next);
  }
  return merged;
}

/** Coalesces presentation invalidations; it never accepts or persists operations. */
export class FrameCoalescer {
  #requestFrame;
  #cancelFrame;
  #paint;
  #maxDirtyRegions;
  #pending = null;
  #scheduled = null;
  #generation = 0;
  #disposed = false;
  #paintedBoardId = null;
  #paintedViewport = null;
  #needsFullRedraw = true;

  constructor({requestFrame, cancelFrame, paint, maxDirtyRegions = 8} = {}) {
    if (typeof requestFrame !== 'function' || typeof cancelFrame !== 'function' ||
        typeof paint !== 'function' || !positiveInteger(maxDirtyRegions)) {
      throw new TypeError('requestFrame, cancelFrame, paint, and a positive region budget are required');
    }
    this.#requestFrame = requestFrame;
    this.#cancelFrame = cancelFrame;
    this.#paint = paint;
    this.#maxDirtyRegions = maxDirtyRegions;
  }

  invalidate({boardId, scene, dirtyRegions, viewport} = {}) {
    if (this.#disposed) return false;
    if (typeof boardId !== 'string' || boardId.length === 0 || !Array.isArray(dirtyRegions) ||
        !validViewport(viewport)) throw new TypeError('boardId, complete dirtyRegions, and viewport are required');

    const previousBoardId = this.#pending?.boardId ?? this.#paintedBoardId;
    const switching = previousBoardId !== null && previousBoardId !== boardId;
    const regions = mergeRegions(dirtyRegions);
    const previousViewport = this.#pending?.viewport ?? this.#paintedViewport;
    const viewportChanged = !switching && previousViewport !== null &&
      ['x', 'y', 'width', 'height'].some(key => previousViewport[key] !== viewport[key]);
    let fullRedraw = regions.length === 0 || switching || viewportChanged || this.#needsFullRedraw ||
      (!switching && this.#pending?.fullRedraw === true);
    let combined = fullRedraw ? [] : mergeRegions([...(switching ? [] : this.#pending?.dirtyRegions ?? []), ...regions]);
    if (combined.length > this.#maxDirtyRegions) {
      fullRedraw = true;
      combined = [];
    }

    const pending = {
      boardId,
      scene: immutableCopy(scene),
      viewport: immutableCopy(viewport),
      dirtyRegions: combined,
      fullRedraw,
    };
    if (switching) this.#retireScheduled();
    this.#pending = pending;
    if (this.#scheduled === null) this.#schedule();
    return true;
  }

  dispose() {
    if (this.#disposed) return false;
    this.#disposed = true;
    this.#pending = null;
    this.#retireScheduled();
    return true;
  }

  #retireScheduled() {
    const scheduled = this.#scheduled;
    this.#scheduled = null;
    this.#generation++;
    if (scheduled !== null && scheduled.handle !== undefined) {
      try { this.#cancelFrame(scheduled.handle); } catch { /* Generation still fences a selected callback. */ }
    }
  }

  #schedule() {
    const generation = this.#generation;
    const scheduled = {handle: undefined};
    this.#scheduled = scheduled;
    let fired = false;
    const callback = () => {
      fired = true;
      if (this.#disposed || generation !== this.#generation || this.#scheduled !== scheduled) return;
      this.#scheduled = null;
      const work = this.#pending;
      this.#pending = null;
      if (work === null) return;
      try {
        this.#paintedBoardId = work.boardId;
        this.#paintedViewport = work.viewport;
        this.#paint({
          boardId: work.boardId,
          scene: work.scene,
          viewport: work.viewport,
          dirtyRegions: work.fullRedraw ? null : immutableCopy(work.dirtyRegions),
          fullRedraw: work.fullRedraw,
        });
        this.#needsFullRedraw = false;
      } catch (error) {
        this.#needsFullRedraw = true;
        if (this.#pending !== null) {
          this.#pending.fullRedraw = true;
          this.#pending.dirtyRegions = [];
        }
        throw error;
      }
    };
    try {
      const handle = this.#requestFrame(callback);
      if (!fired && this.#scheduled === scheduled) scheduled.handle = handle;
    } catch (error) {
      if (this.#scheduled === scheduled) this.#scheduled = null;
      this.#needsFullRedraw = true;
      throw error;
    }
  }
}
