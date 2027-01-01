const MAX_OBSERVATIONS = 4096;

function rectangle(value, name) {
  if (value === null || typeof value !== "object") throw new TypeError(`${name} must be a rectangle`);
  const { x, y, width, height } = value;
  if (![x, y, width, height].every(Number.isFinite) || width < 0 || height < 0) {
    throw new RangeError(`${name} must have finite coordinates and non-negative dimensions`);
  }
  return Object.freeze({ x, y, width, height, top: y, left: x, right: x + width, bottom: y + height });
}

function intersect(a, b) {
  const left = Math.max(a.left, b.left);
  const top = Math.max(a.top, b.top);
  const right = Math.min(a.right, b.right);
  const bottom = Math.min(a.bottom, b.bottom);
  return rectangle({ x: left, y: top, width: Math.max(0, right - left), height: Math.max(0, bottom - top) }, "intersection");
}

function touchesOrOverlaps(a, b) {
  return a.right >= b.left && a.left <= b.right && a.bottom >= b.top && a.top <= b.bottom;
}

function area(rect) {
  return rect.width * rect.height;
}

function thresholdsOf(value) {
  const input = value === undefined ? [0] : Array.isArray(value) ? value : [value];
  if (input.length === 0 || input.some((n) => !Number.isFinite(n) || n < 0 || n > 1)) {
    throw new RangeError("threshold must contain finite values from 0 through 1");
  }
  return [...new Set(input)].sort((a, b) => a - b);
}

function thresholdIndex(ratio, thresholds) {
  const index = thresholds.findIndex((threshold) => ratio < threshold);
  return index === -1 ? thresholds.length : index;
}

/**
 * Make an explicit-geometry IntersectionObserver fixture. Geometry is sampled
 * only by step(); deliver() runs callbacks separately so tests can batch steps.
 * This does not compute layout, scrolling, transforms, root margins, shadow DOM,
 * iframe clipping, or browser scheduling; tests supply every rectangle/clip.
 */
export function createFixtureIntersectionObserver({ rootRect } = {}) {
  let root = rectangle(rootRect ?? { x: 0, y: 0, width: 0, height: 0 }, "rootRect");
  const geometries = new Map();
  const observers = new Set();
  let time = 0;

  function enqueue(observer, target, geometry) {
    const clipped = geometry.clipRects.reduce((current, clip) => intersect(current, clip), geometry.rect);
    const intersectionRect = intersect(clipped, root);
    const isIntersecting = clipped.right >= root.left && clipped.left <= root.right
      && clipped.bottom >= root.top && clipped.top <= root.bottom;
    const targetArea = area(geometry.rect);
    const intersectionRatio = targetArea === 0 ? (isIntersecting ? 1 : 0) : area(intersectionRect) / targetArea;
    const nextIndex = thresholdIndex(intersectionRatio, observer.thresholds);
    const previous = observer.states.get(target);
    if (previous && previous.isIntersecting === isIntersecting && previous.thresholdIndex === nextIndex) return;
    observer.states.set(target, { isIntersecting, thresholdIndex: nextIndex });
    observer.records.push(Object.freeze({
      time,
      target,
      rootBounds: root,
      boundingClientRect: geometry.rect,
      intersectionRect,
      isIntersecting,
      intersectionRatio,
    }));
  }

  function createObserver(callback, { threshold } = {}) {
    if (typeof callback !== "function") throw new TypeError("callback must be a function");
    const observer = {
      callback,
      thresholds: thresholdsOf(threshold),
      targets: new Set(),
      states: new Map(),
      records: [],
      disconnected: false,
    };
    observers.add(observer);
    const publicObserver = Object.freeze({
      get root() { return null; },
      get rootMargin() { return "0px"; },
      get thresholds() { return observer.thresholds; },
      observe(target) {
        if (!geometries.has(target)) throw new TypeError("target needs an explicit rectangle before observation");
        if (observer.targets.has(target)) return;
        if (observer.targets.size >= MAX_OBSERVATIONS) throw new RangeError("observation limit exceeded");
        observer.disconnected = false;
        observer.targets.add(target);
        observer.states.delete(target);
      },
      unobserve(target) {
        observer.targets.delete(target);
        observer.states.delete(target);
        observer.records = observer.records.filter((entry) => entry.target !== target);
      },
      disconnect() {
        observer.targets.clear();
        observer.states.clear();
        observer.records.length = 0;
        observer.disconnected = true;
      },
      takeRecords() {
        const records = observer.records;
        observer.records = [];
        return records;
      },
    });
    observer.publicObserver = publicObserver;
    return publicObserver;
  }

  return Object.freeze({
    createObserver,
    setRootRect(next) { root = rectangle(next, "rootRect"); },
    setRect(target, rect, { clipRects = [] } = {}) {
      if (!Array.isArray(clipRects)) throw new TypeError("clipRects must be an array");
      geometries.set(target, {
        rect: rectangle(rect, "rect"),
        clipRects: clipRects.map((clip) => rectangle(clip, "clipRect")),
      });
    },
    step(nextTime = time + 1) {
      if (!Number.isFinite(nextTime) || nextTime < time) throw new RangeError("step time must be finite and non-decreasing");
      time = nextTime;
      for (const observer of observers) {
        for (const target of observer.targets) enqueue(observer, target, geometries.get(target));
      }
    },
    deliver() {
      let delivered = 0;
      for (const observer of observers) {
        if (observer.disconnected || observer.records.length === 0) continue;
        const records = observer.records;
        observer.records = [];
        observer.callback(records, observer.publicObserver);
        delivered += 1;
      }
      return delivered;
    },
  });
}
