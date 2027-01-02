const MAX_VIEWS = 128;
const MAX_COMPLETIONS = 4096;
const MAX_RECTANGLES_PER_VIEW = 512;

/**
 * Measure synthetic viewport paint exposure from timestamped tile coverage.
 * Each view is active from its startTime until the next view starts, or until
 * observedUntil for the last view. Completion records are grouped by their
 * timestamp, so a same-instant batch has no artificial intermediate state.
 * This is an offline geometry calculation; it does not schedule or measure
 * browser frames.
 *
 * @param {{views: Array<{generation: string|number, startTime: number,
 *   viewport: {x:number,y:number,width:number,height:number}}>,
 *   completions: Array<{generation:string|number,time:number,
 *   rect:{x:number,y:number,width:number,height:number}}>,
 *   observedUntil:number, maxViews?:number, maxCompletions?:number,
 *   maxRectanglesPerView?:number}} input
 */
export function measureScenePaintExposure(input = {}) {
  if (!isRecord(input) || !Array.isArray(input.views) || !Array.isArray(input.completions) ||
      !Number.isFinite(input.observedUntil)) {
    throw new TypeError('views, completions, and finite observedUntil are required');
  }
  const maxViews = boundedLimit(input.maxViews, MAX_VIEWS, 'view limit');
  const maxCompletions = boundedLimit(input.maxCompletions, MAX_COMPLETIONS, 'completion limit');
  const maxRectangles = boundedLimit(input.maxRectanglesPerView, MAX_RECTANGLES_PER_VIEW, 'rectangle limit');
  if (input.views.length > maxViews) throw new RangeError('view limit exceeded');
  if (input.completions.length > maxCompletions) throw new RangeError('completion limit exceeded');

  const seen = new Set();
  for (let index = 0; index < input.views.length; index += 1) {
    const view = input.views[index];
    if (!isRecord(view) || (typeof view.generation !== 'string' && typeof view.generation !== 'number') ||
        (typeof view.generation === 'number' && !Number.isFinite(view.generation)) ||
        !Number.isFinite(view.startTime) || !isRect(view.viewport) ||
        view.viewport.width <= 0 || view.viewport.height <= 0) {
      throw new TypeError(`view ${index} is invalid`);
    }
    if (seen.has(view.generation)) throw new RangeError('view generations must be unique');
    seen.add(view.generation);
    if (index > 0 && view.startTime <= input.views[index - 1].startTime) {
      throw new RangeError('views must have strictly increasing start times');
    }
  }
  if (input.views.some((view) => view.startTime > input.observedUntil)) {
    throw new RangeError('view starts after observation ends');
  }
  for (let index = 0; index < input.completions.length; index += 1) {
    const completion = input.completions[index];
    if (!isRecord(completion) || (typeof completion.generation !== 'string' &&
        typeof completion.generation !== 'number') || !Number.isFinite(completion.time) ||
        !isRect(completion.rect)) throw new TypeError(`completion ${index} is invalid`);
  }

  return input.views.map((view, index) => {
    const endTime = Math.min(input.observedUntil, input.views[index + 1]?.startTime ?? input.observedUntil);
    const width = view.viewport.width;
    const height = view.viewport.height;
    const viewportArea = width * height;
    if (!Number.isFinite(viewportArea)) throw new RangeError('viewport area is unsafe');

    const events = input.completions
      .filter((item) => item.generation === view.generation &&
        item.time >= view.startTime && item.time < endTime)
      .sort((a, b) => a.time - b.time);
    if (events.length > maxRectangles) throw new RangeError('rectangle limit exceeded for view');

    const coverage = [];
    let coveredArea = 0;
    let cursor = view.startTime;
    let exposureAreaTime = 0;
    let firstCoverageAt = null;
    let completeCoverageAt = null;
    const timeline = [];
    let eventIndex = 0;
    while (eventIndex < events.length) {
      const time = events[eventIndex].time;
      exposureAreaTime += (time - cursor) * (viewportArea - coveredArea);
      if (!Number.isFinite(exposureAreaTime)) throw new RangeError('exposure area-time is unsafe');
      const batch = [];
      while (eventIndex < events.length && events[eventIndex].time === time) {
        const clipped = clipRect(events[eventIndex].rect, view.viewport);
        if (clipped) batch.push(clipped);
        eventIndex += 1;
      }
      coverage.push(...batch);
      coveredArea = unionArea(coverage);
      if (coveredArea > 0 && firstCoverageAt === null) firstCoverageAt = time;
      if (coveredArea === viewportArea && completeCoverageAt === null) completeCoverageAt = time;
      timeline.push({ time, coveredArea, uncoveredArea: viewportArea - coveredArea });
      cursor = time;
    }
    exposureAreaTime += (endTime - cursor) * (viewportArea - coveredArea);
    if (!Number.isFinite(exposureAreaTime)) throw new RangeError('exposure area-time is unsafe');
    return {
      generation: view.generation,
      startTime: view.startTime,
      endTime,
      viewportArea,
      firstCoverageAt,
      completeCoverageAt,
      timeToFirstCoverage: firstCoverageAt === null ? null : firstCoverageAt - view.startTime,
      timeToCompleteCoverage: completeCoverageAt === null ? null : completeCoverageAt - view.startTime,
      uncoveredAreaAtEnd: viewportArea - coveredArea,
      exposureAreaTime,
      complete: coveredArea === viewportArea,
      timeline,
    };
  });
}

function boundedLimit(value, fallback, label) {
  const limit = value ?? fallback;
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > fallback) {
    throw new RangeError(`${label} must be between 1 and ${fallback}`);
  }
  return limit;
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isRect(rect) {
  return isRecord(rect) && [rect.x, rect.y, rect.width, rect.height].every(Number.isFinite) &&
    rect.width >= 0 && rect.height >= 0 && Number.isFinite(rect.x + rect.width) &&
    Number.isFinite(rect.y + rect.height);
}

function clipRect(rect, viewport) {
  const left = Math.max(rect.x, viewport.x);
  const top = Math.max(rect.y, viewport.y);
  const right = Math.min(rect.x + rect.width, viewport.x + viewport.width);
  const bottom = Math.min(rect.y + rect.height, viewport.y + viewport.height);
  return right > left && bottom > top ? { left, top, right, bottom } : null;
}

function unionArea(rectangles) {
  if (rectangles.length === 0) return 0;
  const events = [];
  for (const rect of rectangles) {
    events.push({ x: rect.left, top: rect.top, bottom: rect.bottom, delta: 1 });
    events.push({ x: rect.right, top: rect.top, bottom: rect.bottom, delta: -1 });
  }
  events.sort((a, b) => a.x - b.x || a.delta - b.delta);
  const active = [];
  let area = 0;
  let previousX = events[0].x;
  let index = 0;
  while (index < events.length) {
    const x = events[index].x;
    if (x > previousX && active.length) {
      const intervals = active.map(({ top, bottom }) => [top, bottom]);
      intervals.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
      let top = intervals[0][0];
      let bottom = intervals[0][1];
      let coveredHeight = 0;
      for (let next = 1; next < intervals.length; next += 1) {
        if (intervals[next][0] > bottom) {
          coveredHeight += bottom - top;
          top = intervals[next][0];
          bottom = intervals[next][1];
        } else bottom = Math.max(bottom, intervals[next][1]);
      }
      coveredHeight += bottom - top;
      area += (x - previousX) * coveredHeight;
      if (!Number.isFinite(area)) throw new RangeError('coverage area is unsafe');
    }
    while (index < events.length && events[index].x === x) {
      const event = events[index];
      if (event.delta > 0) active.push(event);
      else {
        const activeIndex = active.findIndex((item) => item.top === event.top && item.bottom === event.bottom);
        if (activeIndex >= 0) active.splice(activeIndex, 1);
      }
      index += 1;
    }
    previousX = x;
  }
  return area;
}
