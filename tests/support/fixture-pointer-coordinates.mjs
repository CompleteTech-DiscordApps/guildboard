const defaultMaxDepth = 32;
const hardMaxDepth = 128;

function invalid(message = "Invalid pointer coordinate fixture input") {
  throw new TypeError(message);
}

function finite(value, name, { positive = false, nonnegative = false } = {}) {
  if (
    typeof value !== "number" ||
    !Number.isFinite(value) ||
    (positive && value <= 0) ||
    (nonnegative && value < 0)
  )
    invalid(name);
  return value;
}

function settings(input = {}) {
  if (input === null || typeof input !== "object" || Array.isArray(input)) invalid();
  const parent = input.parent ?? null;
  return {
    parent,
    offsetX: finite(input.offsetX ?? 0, "offsetX"),
    offsetY: finite(input.offsetY ?? 0, "offsetY"),
    scrollX: finite(input.scrollX ?? 0, "scrollX"),
    scrollY: finite(input.scrollY ?? 0, "scrollY"),
    borderLeft: finite(input.borderLeft ?? 0, "borderLeft", { nonnegative: true }),
    borderTop: finite(input.borderTop ?? 0, "borderTop", { nonnegative: true }),
    scaleX: finite(input.scaleX ?? 1, "scaleX", { positive: true }),
    scaleY: finite(input.scaleY ?? 1, "scaleY", { positive: true }),
  };
}

function point(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) invalid("point");
  return { x: finite(value.x, "point.x"), y: finite(value.y, "point.y") };
}

function rectangle(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) invalid("rect");
  return {
    x: finite(value.x, "rect.x"),
    y: finite(value.y, "rect.y"),
    width: finite(value.width, "rect.width", { nonnegative: true }),
    height: finite(value.height, "rect.height", { nonnegative: true }),
  };
}

export function createFixturePointerCoordinates({ maxDepth = defaultMaxDepth } = {}) {
  if (!Number.isInteger(maxDepth) || maxDepth < 1 || maxDepth > hardMaxDepth)
    invalid("maxDepth");

  const spaces = new Set();
  const stateBySpace = new WeakMap();
  let disposed = false;
  let nextId = 0;

  function makeSpace(config, isTop = false) {
    const space = Object.freeze({ id: ++nextId });
    stateBySpace.set(space, { config, detached: false, isTop });
    spaces.add(space);
    return space;
  }

  function state(space) {
    return stateBySpace.get(space);
  }

  function active() {
    if (disposed) throw new Error("Pointer coordinate fixture is disposed");
  }

  function owned(space) {
    if (!space || !spaces.has(space)) invalid("Space does not belong to this fixture");
  }

  function assertParent(parent, child) {
    if (parent === null) return;
    if (!spaces.has(parent) || state(parent).detached) invalid("Parent is not an attached fixture space");
    let current = parent;
    let depth = 1;
    while (current !== null) {
      if (current === child) invalid("Pointer coordinate spaces cannot contain cycles");
      if (depth > maxDepth) invalid("Pointer coordinate space depth exceeded");
      current = state(current).config.parent;
      depth += 1;
    }
  }

  function depthOf(space, replacementParent = undefined) {
    let depth = 1;
    let current = replacementParent === undefined ? state(space).config.parent : replacementParent;
    while (current !== null && !state(current).isTop) {
      current = state(current).config.parent;
      depth += 1;
    }
    if (depth > maxDepth) invalid("Pointer coordinate space depth exceeded");
    return depth;
  }

  function createSpace(config = {}) {
    active();
    const normalized = settings(config);
    const space = makeSpace(normalized);
    try {
      assertParent(normalized.parent, space);
      if (normalized.parent === null) invalid("Use fixture.top as the coordinate root");
      if (depthOf(space) > maxDepth) invalid("Pointer coordinate space depth exceeded");
      return space;
    } catch (error) {
      spaces.delete(space);
      stateBySpace.delete(space);
      throw error;
    }
  }

  function descendants(space) {
    return [...spaces].filter((candidate) => {
      let current = candidate;
      while (current !== null) {
        if (current === space) return true;
        current = state(current).config.parent;
      }
      return false;
    });
  }

  function moveSpace(space, config) {
    active();
    owned(space);
    const target = state(space);
    if (target.isTop) invalid("The top space cannot be moved");
    const normalized = settings({ ...target.config, ...config });
    if (normalized.parent === null) invalid("Use detachSpace to disconnect a subtree");
    assertParent(normalized.parent, space);
    const subtree = descendants(space);
    let depth = depthOf(space, normalized.parent);
    for (const candidate of subtree) {
      let relative = 0;
      let current = candidate;
      while (current !== space) {
        relative += 1;
        current = state(current).config.parent;
      }
      depth = Math.max(depth, depthOf(space, normalized.parent) + relative);
    }
    if (depth > maxDepth) invalid("Pointer coordinate space depth exceeded");
    target.config = normalized;
    target.detached = false;
  }

  function detachSpace(space) {
    active();
    owned(space);
    const target = state(space);
    if (target.isTop) invalid("The top space cannot be detached");
    target.config = { ...target.config, parent: null };
    target.detached = true;
  }

  function toTop(space, localPoint) {
    owned(space);
    let x = localPoint.x;
    let y = localPoint.y;
    let current = space;
    let depth = 0;
    while (!state(current).isTop) {
      depth += 1;
      if (depth > maxDepth) invalid("Pointer coordinate space depth exceeded");
      const own = state(current).config;
      const parent = own.parent;
      if (parent === null || state(parent).detached)
        throw new Error("Space is disconnected from the top surface");
      const parentConfig = state(parent).config;
      x = own.offsetX + own.borderLeft + x * own.scaleX - parentConfig.scrollX;
      y = own.offsetY + own.borderTop + y * own.scaleY - parentConfig.scrollY;
      current = parent;
    }
    if (!Number.isFinite(x) || !Number.isFinite(y)) invalid("Coordinate transform is nonfinite");
    return { x, y };
  }

  const top = makeSpace(settings(), true);

  function translatePoint(from, to, value) {
    active();
    owned(from);
    owned(to);
    const local = point(value);
    const absolute = toTop(from, local);
    if (to === top) return Object.freeze({ x: absolute.x, y: absolute.y });
    const origin = toTop(to, { x: 0, y: 0 });
    // Axis-aligned positive scales make the inverse transform exact and unambiguous.
    let scaleX = 1;
    let scaleY = 1;
    let current = to;
    while (!state(current).isTop) {
      scaleX *= state(current).config.scaleX;
      scaleY *= state(current).config.scaleY;
      current = state(current).config.parent;
    }
    const x = (absolute.x - origin.x) / scaleX;
    const y = (absolute.y - origin.y) / scaleY;
    if (!Number.isFinite(x) || !Number.isFinite(y)) invalid("Coordinate transform is nonfinite");
    return Object.freeze({ x, y });
  }

  function measureRect(space, input) {
    active();
    owned(space);
    const rect = rectangle(input);
    const corners = [
      toTop(space, { x: rect.x, y: rect.y }),
      toTop(space, { x: rect.x + rect.width, y: rect.y }),
      toTop(space, { x: rect.x, y: rect.y + rect.height }),
      toTop(space, { x: rect.x + rect.width, y: rect.y + rect.height }),
    ];
    const xs = corners.map(({ x }) => x);
    const ys = corners.map(({ y }) => y);
    const left = Math.min(...xs);
    const topEdge = Math.min(...ys);
    const right = Math.max(...xs);
    const bottom = Math.max(...ys);
    if (![left, topEdge, right, bottom].every(Number.isFinite))
      invalid("Rectangle transform is nonfinite");
    return Object.freeze({ x: left, y: topEdge, width: right - left, height: bottom - topEdge });
  }

  return Object.freeze({
    top,
    createSpace,
    moveSpace,
    detachSpace,
    measureRect,
    translatePoint,
    dispose() {
      if (disposed) return;
      disposed = true;
      spaces.clear();
    },
  });
}
