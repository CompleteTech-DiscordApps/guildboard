import { beginSceneDragTranslation } from './scene-drag-translation.mjs';

const finiteRect = (value) => value && typeof value === 'object' &&
  Number.isFinite(value.x) && Number.isFinite(value.y) &&
  Number.isFinite(value.width) && Number.isFinite(value.height) &&
  value.width >= 0 && value.height >= 0 &&
  Number.isFinite(value.x + value.width) && Number.isFinite(value.y + value.height);

const bounds = ({x, y, width, height}) => ({left: x, top: y, right: x + width, bottom: y + height});
const overlapsOpen = (a, b) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
const overlapsClosed = (a, b) => a.left <= b.right && a.right >= b.left && a.top <= b.bottom && a.bottom >= b.top;

function movingAwayFromTouch(a, b, dx, dy) {
  return (a.right === b.left && dx < 0) || (a.left === b.right && dx > 0) ||
    (a.bottom === b.top && dy < 0) || (a.top === b.bottom && dy > 0);
}

function sweepFraction(start, obstacle, dx, dy) {
  const axis = (movingMin, movingMax, fixedMin, fixedMax, velocity) => {
    if (velocity === 0) {
      return movingMax < fixedMin || movingMin > fixedMax
        ? null
        : [-Infinity, Infinity];
    }
    const first = (fixedMin - movingMax) / velocity;
    const last = (fixedMax - movingMin) / velocity;
    return first <= last ? [first, last] : [last, first];
  };
  const x = axis(start.left, start.right, obstacle.left, obstacle.right, dx);
  const y = axis(start.top, start.bottom, obstacle.top, obstacle.bottom, dy);
  if (!x || !y) return null;
  const enter = Math.max(x[0], y[0]);
  const leave = Math.min(x[1], y[1]);
  if (enter > leave || leave < 0 || enter > 1) return null;
  return Math.max(0, enter);
}

/**
 * Find the first informational AABB contact while translating a scene selection.
 * Rectangles use finite x/y/width/height bounds; contact does not constrain a drag.
 */
export function findSceneDragObstacleContact(scene, selectedIds, pointerDown, pointerEnd, obstacles) {
  if (!Array.isArray(obstacles)) throw new TypeError('obstacles must be an array');
  const seen = new Set();
  for (const obstacle of obstacles) {
    if (!obstacle || typeof obstacle.id !== 'string' || !obstacle.id || !finiteRect(obstacle)) {
      throw new TypeError('obstacles must have unique ids and finite nonnegative rectangle bounds');
    }
    if (seen.has(obstacle.id)) throw new TypeError('obstacle ids must be unique');
    seen.add(obstacle.id);
  }

  const drag = beginSceneDragTranslation(scene, selectedIds, pointerDown);
  const preview = drag.preview(pointerEnd);
  if (!preview.complete) return {complete: false, reason: preview.reason, fraction: null, contacts: []};

  const before = new Map(scene.map((element) => [element.id, element]));
  const after = new Map(preview.scene.map((element) => [element.id, element]));
  const memberIds = [...new Set(selectedIds)].sort();
  const candidates = [];
  for (const memberId of memberIds) {
    const from = before.get(memberId);
    const to = after.get(memberId);
    if (!from || !to || !finiteRect(from) || !finiteRect(to)) {
      return {complete: false, reason: 'unrepresentable-coordinate', fraction: null, contacts: []};
    }
    const start = bounds(from);
    const end = bounds(to);
    const dx = end.left - start.left;
    const dy = end.top - start.top;
    for (const obstacle of obstacles) {
      const fixed = bounds(obstacle);
      if (overlapsOpen(start, fixed)) {
        candidates.push({fraction: 0, obstacleId: obstacle.id, memberId, kind: 'preexisting-overlap'});
      } else if (overlapsClosed(start, fixed) && movingAwayFromTouch(start, fixed, dx, dy)) {
        continue;
      } else {
        const fraction = sweepFraction(start, fixed, dx, dy);
        if (fraction !== null) candidates.push({fraction, obstacleId: obstacle.id, memberId, kind: 'swept-contact'});
      }
    }
  }

  if (candidates.length === 0) return {complete: true, fraction: null, contacts: []};
  const fraction = Math.min(...candidates.map(({fraction: value}) => value));
  const tied = candidates.filter((candidate) => candidate.fraction === fraction);
  const groups = new Map();
  for (const {obstacleId, memberId, kind} of tied) {
    const key = `${obstacleId}\0${kind}`;
    if (!groups.has(key)) groups.set(key, {obstacleId, kind, memberIds: []});
    groups.get(key).memberIds.push(memberId);
  }
  const contacts = [...groups.values()].map((entry) => ({
    ...entry,
    memberIds: [...new Set(entry.memberIds)].sort(),
  })).sort((a, b) => a.obstacleId.localeCompare(b.obstacleId) || a.kind.localeCompare(b.kind));
  return {complete: true, fraction, contacts};
}
