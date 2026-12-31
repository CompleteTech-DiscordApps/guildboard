const EDGES = ["top", "right", "bottom", "left"];
const OCCLUDER_KINDS = new Set(["sticky", "toolbar"]);

function validRect(rect, field) {
  if (!rect || typeof rect !== "object" || Array.isArray(rect)) return false;
  if ([rect.x, rect.y, rect.width, rect.height].some((value) => typeof value !== "number" || !Number.isFinite(value))) {
    return false;
  }
  return rect.width > 0 && rect.height > 0
    && Object.keys(rect).every((key) => ["x", "y", "width", "height", "kind"].includes(key));
}

function right(rect) { return rect.x + rect.width; }
function bottom(rect) { return rect.y + rect.height; }
function area(rect) { return rect.width * rect.height; }

function coordinateTolerance(...values) {
  return Number.EPSILON * Math.max(1, ...values.map(Math.abs)) * 8;
}

function sameCoordinate(a, b) {
  return Math.abs(a - b) <= coordinateTolerance(a, b);
}

function intersect(a, b) {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  const r = Math.min(right(a), right(b));
  const d = Math.min(bottom(a), bottom(b));
  if (r - x <= coordinateTolerance(x, r) || d - y <= coordinateTolerance(y, d)) return null;
  const width = x === a.x && r === right(a) ? a.width
    : x === b.x && r === right(b) ? b.width : r - x;
  const height = y === a.y && d === bottom(a) ? a.height
    : y === b.y && d === bottom(b) ? b.height : d - y;
  return { x, y, width, height };
}

// Four disjoint rectangles cover the source minus the intersection.
function subtract(source, cut) {
  const overlap = intersect(source, cut);
  if (!overlap) return [source];
  const pieces = [];
  if (overlap.y - source.y > coordinateTolerance(overlap.y, source.y)) {
    pieces.push({ x: source.x, y: source.y, width: source.width, height: overlap.y - source.y });
  }
  if (bottom(source) - bottom(overlap) > coordinateTolerance(bottom(source), bottom(overlap))) {
    pieces.push({ x: source.x, y: bottom(overlap), width: source.width, height: bottom(source) - bottom(overlap) });
  }
  if (overlap.x - source.x > coordinateTolerance(overlap.x, source.x)) {
    pieces.push({ x: source.x, y: overlap.y, width: overlap.x - source.x, height: overlap.height });
  }
  if (right(source) - right(overlap) > coordinateTolerance(right(source), right(overlap))) {
    pieces.push({ x: right(overlap), y: overlap.y, width: right(source) - right(overlap), height: overlap.height });
  }
  return pieces;
}

function intersectStrips(strips, clip) {
  return strips.map((strip) => intersect(strip, clip)).filter(Boolean);
}

function applyClips(rect, clips) {
  let strips = [rect];
  for (const clip of clips) {
    strips = intersectStrips(strips, clip);
    if (strips.length === 0) break;
  }
  return strips;
}

function applyOccluders(strips, occluders) {
  let visible = strips;
  for (const occluder of occluders) {
    visible = visible.flatMap((strip) => subtract(strip, occluder));
  }
  return visible;
}

function edgeAffected(ring, visible, edge) {
  const edgeLength = edge === "top" || edge === "bottom" ? ring.width : ring.height;
  const covered = visible.reduce((sum, rect) => {
    if (edge === "top" && sameCoordinate(rect.y, ring.y)) return sum + rect.width;
    if (edge === "bottom" && sameCoordinate(bottom(rect), bottom(ring))) return sum + rect.width;
    if (edge === "left" && sameCoordinate(rect.x, ring.x)) return sum + rect.height;
    if (edge === "right" && sameCoordinate(right(rect), right(ring))) return sum + rect.height;
    return sum;
  }, 0);
  return edgeLength - covered > coordinateTolerance(edgeLength, covered, ring.x, ring.y, right(ring), bottom(ring));
}

function areaTolerance(rect, actualArea) {
  const edgeTolerance = coordinateTolerance(rect.x, rect.y, right(rect), bottom(rect));
  return edgeTolerance * (rect.width + rect.height) * 2
    + Number.EPSILON * Math.max(1, area(rect), Math.abs(actualArea)) * 8;
}

function validInput(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return false;
  if (typeof input.boardId !== "string" || input.boardId.length === 0
      || typeof input.controlId !== "string" || input.controlId.length === 0) return false;
  if (!validRect(input.ring, "ring") || !validRect(input.target, "target")) return false;
  if (!Array.isArray(input.clips) || input.clips.length === 0 || !input.clips.every((rect) => validRect(rect, "clip"))) return false;
  if (!Array.isArray(input.occluders)) return false;
  return input.occluders.every((item) => item && typeof item === "object" && !Array.isArray(item)
    && OCCLUDER_KINDS.has(item.kind) && validRect(item, "occluder"));
}

function resultFor(input) {
  const ringClipped = applyClips(input.ring, input.clips);
  const visibleStrips = applyOccluders(ringClipped, input.occluders);
  const visibleArea = visibleStrips.reduce((sum, rect) => sum + area(rect), 0);
  const targetStrips = applyOccluders(applyClips(input.target, input.clips), input.occluders);
  const targetVisibleArea = targetStrips.reduce((sum, rect) => sum + area(rect), 0);
  const ringArea = area(input.ring);
  const affectedEdges = EDGES.filter((edge) => edgeAffected(input.ring, visibleStrips, edge));
  const status = visibleArea <= 0 ? "obscured"
    : ringArea - visibleArea > areaTolerance(input.ring, visibleArea) ? "partial" : "visible";
  const targetArea = area(input.target);
  const targetStatus = targetVisibleArea <= 0 ? "obscured"
    : targetArea - targetVisibleArea > areaTolerance(input.target, targetVisibleArea) ? "partial" : "visible";
  return {
    boardId: input.boardId,
    controlId: input.controlId,
    status,
    targetStatus,
    affectedEdges,
    visibleArea,
    visibleStrips,
  };
}

/**
 * Classify caller-supplied axis-aligned focus, clip and occluder rectangles.
 * Returns nonoverlapping visible strips; unsupported or malformed geometry is
 * indeterminate. Coordinates are synthetic observations in one shared space.
 */
export function assessFocusPaint(input) {
  if (!validInput(input)) return { status: "indeterminate", affectedEdges: [], visibleArea: null, visibleStrips: [] };
  try {
    return resultFor(input);
  } catch {
    return { status: "indeterminate", affectedEdges: [], visibleArea: null, visibleStrips: [] };
  }
}

/** Keep the latest synthetic observation scoped by board and control identity. */
export function createFocusPaintEvaluator() {
  const boards = new Map();
  return {
    observe(input) {
      if (!input || typeof input.boardId !== "string" || input.boardId.length === 0
          || typeof input.controlId !== "string" || input.controlId.length === 0) {
        throw new TypeError("Board and control IDs must be nonempty strings");
      }
      const result = assessFocusPaint(input);
      let controls = boards.get(input.boardId);
      if (!controls) {
        controls = new Map();
        boards.set(input.boardId, controls);
      }
      controls.set(input.controlId, result);
      return result;
    },
    get(boardId, controlId) {
      return boards.get(boardId)?.get(controlId);
    },
  };
}
