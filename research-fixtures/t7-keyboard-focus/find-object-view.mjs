const EPSILON = 1e-9;

function assertRect(rect, name, { allowZero = false } = {}) {
  if (
    !rect ||
    !Number.isFinite(rect.x) ||
    !Number.isFinite(rect.y) ||
    !Number.isFinite(rect.width) ||
    !Number.isFinite(rect.height) ||
    (allowZero ? rect.width < 0 || rect.height < 0 : rect.width <= 0 || rect.height <= 0)
  ) {
    const dimensionRule = allowZero ? "nonnegative dimensions" : "positive dimensions";
    throw new TypeError(`${name} must have finite coordinates and ${dimensionRule}`);
  }
}

function overlaps(a, b) {
  return (
    a.x < b.x + b.width - EPSILON &&
    a.x + a.width > b.x + EPSILON &&
    a.y < b.y + b.height - EPSILON &&
    a.y + a.height > b.y + EPSILON
  );
}

function fitsViewport(rect, viewport) {
  return (
    rect.x >= viewport.x - EPSILON &&
    rect.y >= viewport.y - EPSILON &&
    rect.x + rect.width <= viewport.x + viewport.width + EPSILON &&
    rect.y + rect.height <= viewport.y + viewport.height + EPSILON
  );
}

function unique(values) {
  return [...new Set(values.map((value) => (Math.abs(value) < EPSILON ? 0 : value)))];
}

function panCandidates(bounds, viewport, controls) {
  const x = [
    0,
    viewport.x - bounds.x,
    viewport.x + viewport.width - (bounds.x + bounds.width),
  ];
  const y = [
    0,
    viewport.y - bounds.y,
    viewport.y + viewport.height - (bounds.y + bounds.height),
  ];

  for (const control of controls) {
    x.push(control.x - (bounds.x + bounds.width), control.x + control.width - bounds.x);
    y.push(control.y - (bounds.y + bounds.height), control.y + control.height - bounds.y);
  }

  return { x: unique(x), y: unique(y) };
}

function result(state, pan, description, motion) {
  return { state, pan, focus: "invoker", description, motion };
}

/**
 * Offline geometry fixture for GB-T7.03.01.T1 (#246). The proposals for
 * GB-T7.S1 (#229, PR #632) and ADR 0400 (PR #655) cover keyboard access
 * and reduced motion. Keeping focus on the invoker, the motion labels,
 * the messages and using "too-large" for a blocked layout are fixture
 * assumptions pending review before Activity integration.
 *
 * Find the shortest translation into the viewport clear of controls. Rectangles
 * use CSS pixels. Divide by the zoom factor to return a scene-space pan.
 * The fixture never moves focus or applies the pan.
 */
export function findObjectView({ bounds, viewport, controls = [], zoom = 1, reducedMotion = false }) {
  const motion = reducedMotion ? "instant" : "animated";
  const noPan = { x: 0, y: 0 };
  if (bounds == null) {
    return result("absent", noPan, "Focused object is no longer available.", motion);
  }

  assertRect(bounds, "bounds", { allowZero: true });
  assertRect(viewport, "viewport");
  if (!Number.isFinite(zoom) || zoom <= 0) {
    throw new TypeError("zoom must be a finite positive number");
  }
  if (!Array.isArray(controls)) {
    throw new TypeError("controls must be an array of rectangles");
  }
  controls.forEach((control, index) => assertRect(control, `controls[${index}]`));

  if (bounds.width > viewport.width || bounds.height > viewport.height) {
    return result("too-large", noPan, "Focused object cannot fit in the available view.", motion);
  }

  const alreadyClear = fitsViewport(bounds, viewport) && !controls.some((control) => overlaps(bounds, control));
  if (alreadyClear) {
    return result("visible", noPan, "Focused object is already in view.", motion);
  }

  const candidates = panCandidates(bounds, viewport, controls);
  let best = null;
  for (const dx of candidates.x) {
    for (const dy of candidates.y) {
      const moved = { x: bounds.x + dx, y: bounds.y + dy, width: bounds.width, height: bounds.height };
      if (!fitsViewport(moved, viewport) || controls.some((control) => overlaps(moved, control))) continue;
      const distance = dx * dx + dy * dy;
      if (!best || distance < best.distance - EPSILON || (Math.abs(distance - best.distance) <= EPSILON && (dx < best.dx || (dx === best.dx && dy < best.dy)))) {
        best = { dx, dy, distance };
      }
    }
  }

  if (!best) {
    return result("too-large", noPan, "Focused object cannot fit in the available view.", motion);
  }

  return result(
    "panned",
    { x: best.dx / zoom, y: best.dy / zoom },
    "Focused object brought into view.",
    motion,
  );
}
