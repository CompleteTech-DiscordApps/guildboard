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

function intersect(a, b) {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  const r = Math.min(right(a), right(b));
  const d = Math.min(bottom(a), bottom(b));
  return r > x && d > y ? { x, y, width: r - x, height: d - y } : null;
}

// Four disjoint rectangles cover the source minus the intersection.
function subtract(source, cut) {
  const overlap = intersect(source, cut);
  if (!overlap) return [source];
  const pieces = [];
  if (overlap.y > source.y) pieces.push({ x: source.x, y: source.y, width: source.width, height: overlap.y - source.y });
  if (bottom(overlap) < bottom(source)) {
    pieces.push({ x: source.x, y: bottom(overlap), width: source.width, height: bottom(source) - bottom(overlap) });
  }
  if (overlap.x > source.x) pieces.push({ x: source.x, y: overlap.y, width: overlap.x - source.x, height: overlap.height });
  if (right(overlap) < right(source)) {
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
    if (edge === "top" && rect.y === ring.y) return sum + rect.width;
    if (edge === "bottom" && bottom(rect) === bottom(ring)) return sum + rect.width;
    if (edge === "left" && rect.x === ring.x) return sum + rect.height;
    if (edge === "right" && right(rect) === right(ring)) return sum + rect.height;
    return sum;
  }, 0);
  return covered + Number.EPSILON < edgeLength;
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
  const status = visibleArea <= 0 ? "obscured" : visibleArea + Number.EPSILON < ringArea ? "partial" : "visible";
  const targetStatus = targetVisibleArea <= 0 ? "obscured"
    : targetVisibleArea + Number.EPSILON < area(input.target) ? "partial" : "visible";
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
