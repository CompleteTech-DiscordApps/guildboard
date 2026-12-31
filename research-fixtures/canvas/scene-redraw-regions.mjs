/**
 * Estimate the viewport area touched by changed objects' old and new screen
 * footprints. This is a workload estimate; it does not schedule or perform a
 * render.
 *
 * Rectangles use finite { x, y, width, height } coordinates. A null before or
 * after footprint represents an addition or removal. Invalid footprints are
 * omitted from the estimate and make coverage incomplete.
 */
export function measureSceneRedrawRegions({
  viewport,
  changes,
  padding = 0,
  maxChanges = 256,
} = {}) {
  const invalid = () => ({
    area: 0,
    complete: false,
    processedChanges: 0,
    invalidChanges: 0,
    limitReached: false,
  });

  if (!isRect(viewport) || !Number.isFinite(viewport.x + viewport.width) ||
      !Number.isFinite(viewport.y + viewport.height) || !Number.isFinite(padding) || padding < 0 ||
      !Array.isArray(changes) || !Number.isInteger(maxChanges) || maxChanges < 1) {
    return invalid();
  }

  const limit = Math.min(maxChanges, MAX_CHANGES);
  const limitReached = changes.length > limit;
  const footprints = [];
  let invalidChanges = 0;
  const count = Math.min(changes.length, limit);

  for (let index = 0; index < count; index += 1) {
    const change = changes[index];
    if (!change || typeof change !== 'object' || Array.isArray(change) ||
        (change.before == null && change.after == null)) {
      invalidChanges += 1;
      continue;
    }

    let hasInvalidFootprint = false;
    for (const rect of [change.before, change.after]) {
      if (rect == null) continue;
      if (!isRect(rect)) {
        hasInvalidFootprint = true;
        continue;
      }
      const left = Math.max(viewport.x, rect.x - padding);
      const top = Math.max(viewport.y, rect.y - padding);
      const rectRight = rect.x + rect.width + padding;
      const rectBottom = rect.y + rect.height + padding;
      const right = Math.min(viewport.x + viewport.width, rectRight);
      const bottom = Math.min(viewport.y + viewport.height, rectBottom);
      if (![left, top, rectRight, rectBottom, right, bottom].every(Number.isFinite)) {
        hasInvalidFootprint = true;
        continue;
      }
      if (right > left && bottom > top) footprints.push({ left, top, right, bottom });
    }
    if (hasInvalidFootprint) invalidChanges += 1;
  }

  const area = unionArea(footprints);
  return {
    area,
    complete: area !== null && !limitReached && invalidChanges === 0,
    processedChanges: count,
    invalidChanges,
    limitReached,
  };
}

const MAX_CHANGES = 256;

function isRect(rect) {
  if (!rect || typeof rect !== 'object' || Array.isArray(rect) ||
      ![rect.x, rect.y, rect.width, rect.height].every(Number.isFinite)) return false;
  return rect.width >= 0 && rect.height >= 0 &&
    Number.isFinite(rect.x + rect.width) && Number.isFinite(rect.y + rect.height);
}

function unionArea(rectangles) {
  if (rectangles.length === 0) return 0;
  const events = [];
  for (const rect of rectangles) {
    events.push({ x: rect.left, top: rect.top, bottom: rect.bottom, delta: 1 });
    events.push({ x: rect.right, top: rect.top, bottom: rect.bottom, delta: -1 });
  }
  events.sort((a, b) => a.x - b.x || a.delta - b.delta);

  let area = 0;
  let previousX = events[0].x;
  const active = [];
  let index = 0;
  while (index < events.length) {
    const x = events[index].x;
    if (x > previousX && active.length > 0) {
      const intervals = active.map(({ top, bottom }) => [top, bottom]);
      intervals.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
      let coveredY = 0;
      let start = intervals[0][0];
      let end = intervals[0][1];
      for (let intervalIndex = 1; intervalIndex < intervals.length; intervalIndex += 1) {
        const [nextStart, nextEnd] = intervals[intervalIndex];
        if (nextStart > end) {
          coveredY += end - start;
          start = nextStart;
          end = nextEnd;
        } else {
          end = Math.max(end, nextEnd);
        }
      }
      coveredY += end - start;
      area += (x - previousX) * coveredY;
      if (!Number.isFinite(area)) return null;
    }

    while (index < events.length && events[index].x === x) {
      const event = events[index];
      if (event.delta > 0) {
        active.push(event);
      } else {
        const activeIndex = active.findIndex((item) =>
          item.top === event.top && item.bottom === event.bottom);
        if (activeIndex >= 0) active.splice(activeIndex, 1);
      }
      index += 1;
    }
    previousX = x;
  }
  return area;
}
