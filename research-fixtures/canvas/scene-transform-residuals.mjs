import { isDeepStrictEqual } from 'node:util';

// Fixture work limits, independent of application or storage limits.
const POINT_LIMIT = 100_000;
const ELEMENT_LIMIT = 10_000;
const TAU = 2 * Math.PI;
const paths = new Set(['line', 'arrow', 'freedraw']);
const boxes = new Set(['rectangle', 'ellipse', 'diamond', 'text']);
const measuredFields = new Set(['x', 'y', 'width', 'height', 'angle', 'points', 'index', 'isDeleted']);
const refuse = reason => ({ supported: false, reason });
const validId = id => typeof id === 'string' && id.length > 0 && id.length <= 256;
const finitePoint = p => Number.isFinite(p?.x) && Number.isFinite(p?.y);
const boundedList = list => Array.isArray(list) && list.length <= ELEMENT_LIMIT;

function indexIds(ids) {
  const seen = new Set();
  const duplicates = new Set();
  for (const id of ids) {
    if (seen.has(id)) duplicates.add(id);
    seen.add(id);
  }
  return { seen, duplicates: [...duplicates].sort() };
}

// Charge both observations in full before inspecting even the first vertex.
// A duplicate, tombstone or unrelated path cannot bypass the shared budget.
function preflight(before, after, limit) {
  for (const scene of [before, after]) {
    for (const element of scene) {
      if (!validId(element?.id) ||
          (element.isDeleted !== undefined && typeof element.isDeleted !== 'boolean') ||
          (element.points !== undefined && !Array.isArray(element.points))) return 'invalid-element';
      limit -= 4 + (element.points?.length ?? 0);
      if (limit < 0) return 'point-limit-exceeded';
    }
  }
  return null;
}

function rotation(angle) {
  const radians = angle % TAU;
  const c = Math.cos(radians);
  const s = Math.sin(radians);
  return (x, y) => ({ x: c * x - s * y, y: s * x + c * y });
}

function rigidMotion(transform) {
  if (!finitePoint(transform?.pivot) || !finitePoint(transform.translation) ||
      !Number.isFinite(transform.rotationRadians) ||
      Object.keys(transform).some(key => !['pivot', 'translation', 'rotationRadians'].includes(key))) {
    return null;
  }
  const { pivot, translation, rotationRadians } = transform;
  const rotate = rotation(rotationRadians);
  return {
    rotationRadians,
    apply({ x, y }) {
      if (rotationRadians % TAU === 0) return { x: x + translation.x, y: y + translation.y };
      const offset = rotate(x - pivot.x, y - pivot.y);
      return { x: pivot.x + offset.x + translation.x, y: pivot.y + offset.y + translation.y };
    },
  };
}

function worldPoints(element) {
  const { x, y, width, height, angle, type, points = [] } = element;
  if (![x, y, width, height, angle].every(Number.isFinite) || width < 0 || height < 0 ||
      (paths.has(type) ? points.length < 2 : !boxes.has(type) || points.length !== 0)) return null;

  const cx = width / 2;
  const cy = height / 2;
  const rotate = rotation(angle);
  const world = (u, v) => {
    const offset = rotate(u - cx, v - cy);
    return { x: x + cx + offset.x, y: y + cy + offset.y };
  };
  const result = [world(0, 0), world(width, 0), world(width, height), world(0, height)];
  for (const vertex of points) {
    const point = Array.isArray(vertex) && vertex.length === 2
      ? { x: vertex[0], y: vertex[1] } : vertex;
    if (!finitePoint(point)) return null;
    result.push(world(point.x, point.y));
  }
  return result.every(finitePoint) ? result : null;
}

function observe(scene) {
  const ids = indexIds(scene.map(element => element.id));
  const live = new Map();
  for (const element of scene) {
    if (element.isDeleted) continue;
    if (element.startBinding != null || element.endBinding != null || element.elbowed) {
      return refuse('connectors-unsupported');
    }
    if (!validId(element.index) || !validId(element.ownerId) ||
        !Array.isArray(element.groupIds) || element.groupIds.length > 16 ||
        !Array.from(element.groupIds).every(validId)) return refuse('invalid-metadata');
    const points = worldPoints(element);
    if (!points) return refuse('invalid-geometry');
    live.set(element.id, { element, points });
  }
  return { live, duplicates: ids.duplicates };
}

function displayOrder(ids, scene) {
  return [...ids].sort((a, b) => {
    const left = scene.get(a).element.index;
    const right = scene.get(b).element.index;
    if (left !== right) return left < right ? -1 : 1;
    return a < b ? -1 : a > b ? 1 : 0;
  });
}

function changedFields(before, after) {
  const fields = new Set([...Object.keys(before), ...Object.keys(after)]);
  return [...fields].filter(key => !measuredFields.has(key) &&
    (Object.hasOwn(before, key) !== Object.hasOwn(after, key) ||
     !isDeepStrictEqual(before[key], after[key])));
}

function compareGeometry(before, after, transform, positionTolerance, angleTolerance) {
  const { id, angle } = before.element;
  const deviations = [];
  const expectedAngle = (angle % TAU + (transform ? transform.rotationRadians % TAU : 0)) % TAU;
  const actualAngle = after.element.angle % TAU;
  const difference = Math.abs(expectedAngle - actualAngle) % TAU;
  const error = Math.min(difference, TAU - difference);
  if (error > angleTolerance) {
    deviations.push({ id, kind: 'angle', expected: expectedAngle, actual: actualAngle, error });
  }

  const count = Math.min(before.points.length, after.points.length);
  for (let i = 0; i < count; i++) {
    const original = before.points[i];
    const expected = transform ? transform.apply(original) : original;
    const actual = after.points[i];
    const distance = Math.hypot(actual.x - expected.x, actual.y - expected.y);
    if (!Number.isFinite(distance)) return null;
    if (distance > positionTolerance) {
      deviations.push({ id, kind: i < 4 ? 'corner' : 'vertex', index: i < 4 ? i : i - 4,
        expected, actual, error: distance });
    }
  }
  return deviations;
}

/**
 * Check synthetic observations only. Each live record carries id, index, ownerId,
 * groupIds, type, x/y, width/height and angle in radians. Local path vertices
 * may be [x,y] or {x,y}. Corners run clockwise from the local top left.
 * The caller supplies the full selection and a world transform (rotate around
 * pivot, then add translation). No group expansion or connector resolution.
 *
 * Both inclusive tolerances are required (board units and radians). Budget
 * four corners plus every path vertex per record in both observations.
 * An unsupported input has no verdict. Reports compare only unique live pairs,
 * and layer keys may be renumbered so long as relative order is preserved.
 */
export function checkSceneTransformResiduals(input) {
  const { before, after, selectedIds, transform, positionTolerance, angleTolerance,
    maxTotalPoints = POINT_LIMIT } = input ?? {};
  if (!boundedList(before) || !boundedList(after) || !boundedList(selectedIds) ||
      !Array.from(selectedIds).every(validId)) return refuse('invalid-input');
  if (!Number.isFinite(positionTolerance) || positionTolerance < 0 ||
      !Number.isFinite(angleTolerance) || angleTolerance < 0) return refuse('invalid-tolerance');
  if (!Number.isSafeInteger(maxTotalPoints) || maxTotalPoints < 1 || maxTotalPoints > POINT_LIMIT) {
    return refuse('invalid-point-limit');
  }
  const motion = rigidMotion(transform);
  if (!motion) return refuse('invalid-transform');

  const reason = preflight(before, after, maxTotalPoints);
  if (reason) return refuse(reason);
  const initial = observe(before);
  if (!initial.live) return initial;
  const final = observe(after);
  if (!final.live) return final;
  const selected = indexIds(selectedIds);
  const duplicateIds = { before: initial.duplicates, after: final.duplicates, selected: selected.duplicates };
  const ambiguous = new Set([...initial.duplicates, ...final.duplicates]);
  const required = new Set([...initial.live.keys(), ...selected.seen]);
  const missingIds = {
    before: [...selected.seen].filter(id => !initial.live.has(id)).sort(),
    after: [...required].filter(id => !final.live.has(id)).sort(),
  };
  const addedIds = [...final.live.keys()].filter(id => !initial.live.has(id)).sort();
  const common = [...initial.live.keys()].filter(id => final.live.has(id) && !ambiguous.has(id)).sort();
  const oldOrder = displayOrder(common, initial.live);
  const newOrder = displayOrder(common, final.live);
  const changedRelativeOrder = isDeepStrictEqual(oldOrder, newOrder) ? null : { before: oldOrder, after: newOrder };

  const deviations = [];
  const unexpectedChanges = [];
  for (const id of common) {
    const a = initial.live.get(id);
    const b = final.live.get(id);
    const fields = changedFields(a.element, b.element);
    if (a.points.length !== b.points.length) fields.push('points.length');
    const target = selected.seen.has(id);
    const errors = compareGeometry(a, b, target ? motion : null, positionTolerance, angleTolerance);
    if (!errors) return refuse('nonfinite-result');
    if (target) {
      for (const error of errors) deviations.push(error);
    } else if (errors.length) fields.push('geometry');
    if (fields.length) unexpectedChanges.push({ id, fields: fields.sort() });
  }
  const ok = !ambiguous.size && !selected.duplicates.length && !missingIds.before.length &&
    !missingIds.after.length && !addedIds.length && !changedRelativeOrder &&
    !unexpectedChanges.length && !deviations.length;
  return { supported: true, ok, missingIds, duplicateIds, addedIds, unexpectedChanges,
    changedRelativeOrder, deviations };
}
