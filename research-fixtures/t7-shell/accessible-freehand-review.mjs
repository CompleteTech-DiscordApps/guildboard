const MAX_POINTS = 10000;
const MAX_OVERVIEW_MARKS = 8;

/**
 * Build a small, nonvisual review control for a synthetic freehand stroke.
 * The control reports geometry only; it does not edit a path or make decisions
 * about production canvas geometry.
 */
export function createAccessibleFreehandReview({
  document,
  root,
  stroke,
  stepDistance = 24,
  visible = true,
  focusFallback,
} = {}) {
  if (!document?.createElement || !root?.replaceChildren) {
    throw new TypeError("A document and replaceable root element are required.");
  }
  if (!Number.isFinite(stepDistance) || stepDistance <= 0) {
    throw new TypeError("stepDistance must be a positive finite number.");
  }

  let acceptedStroke = normalizeStroke(stroke);
  let distance = 0;
  let isVisible = Boolean(visible);
  const panel = document.createElement("section");
  panel.setAttribute("aria-labelledby", "freehand-review-title");
  const title = document.createElement("h2");
  title.id = "freehand-review-title";
  title.textContent = "Freehand stroke review";
  const overview = document.createElement("p");
  overview.setAttribute("aria-label", "Stroke overview");
  const readout = document.createElement("p");
  readout.setAttribute("aria-label", "Current stroke position");
  const status = document.createElement("p");
  status.setAttribute("role", "status");
  status.setAttribute("aria-live", "polite");
  status.setAttribute("aria-atomic", "true");

  const controls = document.createElement("div");
  const start = makeButton("Go to start of stroke", goToStart);
  const previous = makeButton("Previous section", movePrevious);
  const next = makeButton("Next section", moveNext);
  const end = makeButton("Go to end of stroke", goToEnd);
  controls.append(start, previous, next, end);
  panel.append(title, overview, readout, status, controls);
  root.replaceChildren(panel);

  function makeButton(label, action) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = label;
    button.setAttribute("aria-label", label);
    button.addEventListener("click", action);
    return button;
  }

  function render(announcement = "") {
    const active = document.activeElement;
    const hadFocus = panel.contains(active);
    panel.hidden = !isVisible;
    if (!isVisible) {
      overview.textContent = "";
      readout.textContent = "";
      status.textContent = "";
      if (hadFocus) focusFallback?.focus?.();
      return;
    }

    overview.textContent = describeOverview(acceptedStroke);
    const sample = pointAtDistance(acceptedStroke, distance);
    const progress = acceptedStroke.totalDistance === 0
      ? 0
      : (distance / acceptedStroke.totalDistance) * 100;
    readout.textContent = `Position ${formatPoint(sample.point)}; direction ${sample.direction}; ` +
      `${formatNumber(distance)} of ${formatNumber(acceptedStroke.totalDistance)} units travelled; ` +
      `${formatNumber(progress)} percent complete.`;
    if (announcement) status.textContent = announcement;

    const atStart = distance <= 0;
    const atEnd = distance >= acceptedStroke.totalDistance;
    start.disabled = atStart;
    previous.disabled = atStart;
    next.disabled = atEnd;
    end.disabled = atEnd;

    if (hadFocus && active?.disabled) {
      const replacement = active === start || active === previous
        ? next
        : previous;
      if (!replacement.disabled) replacement.focus();
      else focusFallback?.focus?.();
    }
  }

  function goToStart() {
    if (!isVisible || distance <= 0) return;
    distance = 0;
    render("Moved to the start of the stroke.");
  }

  function goToEnd() {
    if (!isVisible || distance >= acceptedStroke.totalDistance) return;
    distance = acceptedStroke.totalDistance;
    render("Moved to the end of the stroke.");
  }

  function movePrevious() {
    if (!isVisible || distance <= 0) return;
    distance = Math.max(0, distance - stepDistance);
    render(`Moved to ${formatNumber(distance)} units travelled.`);
  }

  function moveNext() {
    if (!isVisible || distance >= acceptedStroke.totalDistance) return;
    distance = Math.min(acceptedStroke.totalDistance, distance + stepDistance);
    render(`Moved to ${formatNumber(distance)} units travelled.`);
  }

  function update(changes = {}) {
    if (!changes || typeof changes !== "object") throw new TypeError("changes must be an object.");
    const oldActive = document.activeElement;
    if (Object.hasOwn(changes, "stroke")) {
      const updated = normalizeStroke(changes.stroke);
      if (updated.id !== acceptedStroke.id) distance = 0;
      else distance = Math.min(distance, updated.totalDistance);
      acceptedStroke = updated;
    }
    if (Object.hasOwn(changes, "visible")) {
      const nextVisible = Boolean(changes.visible);
      if (isVisible && !nextVisible) distance = 0;
      isVisible = nextVisible;
    }
    render();
    if (!isVisible && panel.contains(oldActive)) focusFallback?.focus?.();
  }

  function getSnapshot() {
    const sample = pointAtDistance(acceptedStroke, distance);
    return {
      strokeId: acceptedStroke.id,
      distance,
      totalDistance: acceptedStroke.totalDistance,
      position: { ...sample.point },
      direction: sample.direction,
      visible: isVisible,
    };
  }

  render();
  return { update, getSnapshot };
}

function normalizeStroke(stroke) {
  if (!stroke || typeof stroke.id !== "string" || stroke.id.length === 0 ||
      !Array.isArray(stroke.points) || stroke.points.length === 0 || stroke.points.length > MAX_POINTS) {
    throw new TypeError(`A stroke needs an ID and between 1 and ${MAX_POINTS} points.`);
  }
  const points = stroke.points.map((point) => {
    if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) {
      throw new TypeError("Each stroke point needs finite x and y coordinates.");
    }
    return { x: point.x, y: point.y };
  });
  const cumulative = [0];
  for (let index = 1; index < points.length; index += 1) {
    const dx = points[index].x - points[index - 1].x;
    const dy = points[index].y - points[index - 1].y;
    cumulative.push(cumulative[index - 1] + Math.hypot(dx, dy));
  }
  return { id: stroke.id, points, cumulative, totalDistance: cumulative.at(-1) };
}

function pointAtDistance(stroke, target) {
  const { points, cumulative } = stroke;
  let segment = -1;
  for (let index = 0; index < cumulative.length - 1; index += 1) {
    if (cumulative[index + 1] > cumulative[index] && target <= cumulative[index + 1]) {
      segment = index;
      break;
    }
  }
  if (segment < 0) {
    for (let index = cumulative.length - 2; index >= 0; index -= 1) {
      if (cumulative[index + 1] > cumulative[index]) {
        segment = index;
        break;
      }
    }
  }
  if (segment < 0) return { point: { ...points[0] }, direction: "stationary" };
  const startDistance = cumulative[segment];
  const length = cumulative[segment + 1] - startDistance;
  const ratio = Math.max(0, Math.min(1, (target - startDistance) / length));
  const from = points[segment];
  const to = points[segment + 1];
  return {
    point: { x: from.x + (to.x - from.x) * ratio, y: from.y + (to.y - from.y) * ratio },
    direction: describeDirection(to.x - from.x, to.y - from.y),
  };
}

function describeDirection(dx, dy) {
  const directions = ["right", "down-right", "down", "down-left", "left", "up-left", "up", "up-right"];
  const octant = (Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) + 8) % 8;
  return directions[octant];
}

function describeOverview(stroke) {
  const markCount = stroke.totalDistance === 0 ? 1 : Math.min(MAX_OVERVIEW_MARKS, stroke.points.length);
  const marks = [];
  for (let index = 0; index < markCount; index += 1) {
    const target = markCount === 1 ? 0 : stroke.totalDistance * index / (markCount - 1);
    marks.push(formatPoint(pointAtDistance(stroke, target).point));
  }
  return `Stroke overview, ${markCount} positions from start to end: ${marks.join("; ")}.`;
}

function formatPoint(point) {
  return `(${formatNumber(point.x)}, ${formatNumber(point.y)})`;
}

function formatNumber(value) {
  return String(Number(value.toFixed(2)));
}
