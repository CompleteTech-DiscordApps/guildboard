import { projectLayerSelection } from './layer-selection.mjs';

const DEFAULT_WORK_LIMIT = 50_000;
const MAX_TRACE_POINTS = 2_048;
const MAX_OUTLINE_POINTS = 2_048;
const MAX_VISIBLE_OBJECTS = 10_000;
const MAX_TOTAL_OUTLINE_POINTS = 100_000;
const MAX_ADDITIVE_IDS = 10_000;

function samePoint(a, b) {
  return a.x === b.x && a.y === b.y;
}

function normalizeRing(points, label, maxPoints) {
  if (!Array.isArray(points) || points.length < 3 || points.length > maxPoints) {
    throw new TypeError(`${label} must contain 3 to ${maxPoints} points`);
  }

  const ring = [];
  for (const point of points) {
    if (
      point === null ||
      typeof point !== 'object' ||
      !Number.isFinite(point.x) ||
      !Number.isFinite(point.y)
    ) {
      throw new TypeError(`${label} points must have finite x and y coordinates`);
    }
    if (!ring.length || !samePoint(ring.at(-1), point)) ring.push({ x: point.x, y: point.y });
  }
  if (ring.length > 1 && samePoint(ring[0], ring.at(-1))) ring.pop();
  if (ring.length < 3) throw new TypeError(`${label} must contain 3 distinct consecutive points`);
  return ring;
}

function cross(a, b, c) {
  return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
}

function onSegment(point, a, b) {
  return (
    cross(a, b, point) === 0 &&
    point.x >= Math.min(a.x, b.x) && point.x <= Math.max(a.x, b.x) &&
    point.y >= Math.min(a.y, b.y) && point.y <= Math.max(a.y, b.y)
  );
}

function pointRelation(point, ring, spend) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    spend();
    const a = ring[j];
    const b = ring[i];
    if (onSegment(point, a, b)) return 'boundary';
    if ((a.y > point.y) !== (b.y > point.y)) {
      const crossingX = a.x + ((point.y - a.y) * (b.x - a.x)) / (b.y - a.y);
      if (point.x < crossingX) inside = !inside;
    }
  }
  return inside ? 'inside' : 'outside';
}

function segmentRelation(a, b, c, d, spend) {
  spend();
  const abC = cross(a, b, c);
  const abD = cross(a, b, d);
  const cdA = cross(c, d, a);
  const cdB = cross(c, d, b);
  if (abC === 0 && onSegment(c, a, b)) return 'touch';
  if (abD === 0 && onSegment(d, a, b)) return 'touch';
  if (cdA === 0 && onSegment(a, c, d)) return 'touch';
  if (cdB === 0 && onSegment(b, c, d)) return 'touch';
  return ((abC > 0) !== (abD > 0) && (cdA > 0) !== (cdB > 0)) ? 'cross' : 'none';
}

function edges(ring) {
  return ring.map((point, index) => [point, ring[(index + 1) % ring.length]]);
}

function classify(objectRing, lassoRing, mode, spend) {
  let boundariesMeet = false;
  let properCrossing = false;
  for (const [objectStart, objectEnd] of edges(objectRing)) {
    for (const [lassoStart, lassoEnd] of edges(lassoRing)) {
      const relation = segmentRelation(objectStart, objectEnd, lassoStart, lassoEnd, spend);
      if (relation !== 'none') boundariesMeet = true;
      if (relation === 'cross') properCrossing = true;
    }
  }

  let objectInside = true;
  for (const point of objectRing) {
    const relation = pointRelation(point, lassoRing, spend);
    if (relation === 'outside') objectInside = false;
    if (relation !== 'inside') boundariesMeet ||= relation === 'boundary';
  }

  let lassoInside = false;
  for (const point of lassoRing) {
    const relation = pointRelation(point, objectRing, spend);
    if (relation !== 'outside') lassoInside = true;
  }

  if (mode === 'containment') return objectInside && !properCrossing;
  return boundariesMeet || properCrossing || objectInside || lassoInside;
}

/**
 * Research-only freeform selection preview over closed scene-space polygon outlines.
 * Boundary contact is an intersection and may count as containment. Self-crossing
 * traces use the even-odd fill rule. `workLimit` caps segment and point-in-polygon
 * predicates; input shape caps bound validation and projection work. This helper
 * does not add a product gesture.
 */
export function previewLassoSelection({
  trace,
  objects,
  mode = 'intersection',
  additiveIds = [],
  workLimit = DEFAULT_WORK_LIMIT,
}) {
  if (!Array.isArray(objects)) throw new TypeError('objects must be an array');
  if (!Array.isArray(additiveIds)) throw new TypeError('additiveIds must be an array');
  if (objects.length > MAX_VISIBLE_OBJECTS || additiveIds.length > MAX_ADDITIVE_IDS) {
    throw new TypeError('objects or additiveIds exceed the experiment input limit');
  }
  if (additiveIds.some((id) => typeof id !== 'string')) throw new TypeError('additive IDs must be strings');
  if (mode !== 'containment' && mode !== 'intersection') throw new TypeError('unsupported selection mode');
  if (!Number.isSafeInteger(workLimit) || workLimit < 1) throw new TypeError('workLimit must be a positive safe integer');

  const lassoRing = normalizeRing(trace, 'trace', MAX_TRACE_POINTS);
  const visible = objects.filter((object) => !object?.isDeleted && object?.available !== false);
  let totalOutlinePoints = 0;
  const outlines = visible.map((object) => {
    if (typeof object?.id !== 'string' || typeof object?.index !== 'string') {
      throw new TypeError('visible objects need string IDs and display indices');
    }
    const outline = normalizeRing(object.outline, `outline for ${object.id}`, MAX_OUTLINE_POINTS);
    totalOutlinePoints += outline.length;
    if (totalOutlinePoints > MAX_TOTAL_OUTLINE_POINTS) {
      throw new TypeError('visible outlines exceed the experiment input limit');
    }
    return [object, outline];
  });

  let work = 0;
  const spend = () => {
    work += 1;
    if (work > workLimit) throw new RangeError('work limit exhausted');
  };
  const matched = [];
  try {
    for (const [object, outline] of outlines) {
      if (classify(outline, lassoRing, mode, spend)) matched.push(object.id);
    }
  } catch (error) {
    if (error instanceof RangeError && error.message === 'work limit exhausted') {
      return { status: 'incomplete', reason: 'work-limit', work, live: [], vanished: [] };
    }
    throw error;
  }

  const requested = new Set([...additiveIds, ...matched]);
  const projection = projectLayerSelection(
    visible.map((object) => ({ ...object, isDeleted: false })),
    [...requested],
  );
  return { status: 'complete', work, ...projection };
}
