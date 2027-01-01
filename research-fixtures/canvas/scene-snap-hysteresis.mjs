import { snapSelectionPreview } from './canvas-snap-guides.mjs';

// Local fixture limits. Each target contributes at most 3 x 3 pairs per axis.
const MAX_SELECTION = 100;
const MAX_TARGETS = 500;
const MAX_ID_LENGTH = 128;

function checkCoordinates(x, y) {
  if (!Number.isFinite(x) || !Number.isFinite(y)) throw new RangeError('expected finite coordinates');
}

function bounds(x, y, width, height) {
  checkCoordinates(x, y);
  if (!Number.isFinite(width) || width < 0 || !Number.isFinite(height) || height < 0 ||
      !Number.isFinite(x + width) || !Number.isFinite(y + height)) {
    throw new RangeError('invalid bounds');
  }
  return { x, y, width, height };
}

// Snapshot only the box fields, keeping arbitrary scene metadata out of the drag.
function snapshot(items, limit) {
  if (!Array.isArray(items)) throw new TypeError('expected an array of bounds');
  const count = items.length;
  if (count > limit) throw new RangeError('too many bounds');
  const boxes = [];
  for (let i = 0; i < count; i++) {
    const item = items[i];
    if (!item || typeof item !== 'object' || Array.isArray(item)) throw new TypeError('invalid box');
    const { id, x, y, width, height, isDeleted = false } = item;
    if (typeof id !== 'string' || !id.length || id.length > MAX_ID_LENGTH ||
        typeof isDeleted !== 'boolean') throw new TypeError('invalid box identity');
    boxes.push({ id, ...bounds(x, y, width, height), isDeleted });
  }
  return boxes;
}

function selectionBounds(boxes) {
  const ids = new Set(boxes.map(box => box.id));
  if (!boxes.length || boxes.some(box => box.isDeleted) || ids.size !== boxes.length) {
    throw new RangeError('selection must contain distinct live boxes');
  }
  const x = Math.min(...boxes.map(box => box.x));
  const y = Math.min(...boxes.map(box => box.y));
  const right = Math.max(...boxes.map(box => box.x + box.width));
  const bottom = Math.max(...boxes.map(box => box.y + box.height));
  return bounds(x, y, right - x, bottom - y);
}

function anchorCoordinate(target, { axis, stationaryAnchor }) {
  const size = axis === 'x' ? target.width : target.height;
  if (stationaryAnchor === 'center') return target[axis] + size / 2;
  if (stationaryAnchor === 'right' || stationaryAnchor === 'bottom') return target[axis] + size;
  return target[axis];
}

// The helper has already sorted and filtered these candidates by release distance.
// A closer pair can win only when the original pair has gone out of range or moved.
function choose(candidates, held, captureBoard, targets) {
  const previous = held?.candidate;
  const retained = previous && candidates.find(c =>
    c.stationaryId === previous.stationaryId &&
    c.movingAnchor === previous.movingAnchor &&
    c.stationaryAnchor === previous.stationaryAnchor &&
    anchorCoordinate(targets.get(c.stationaryId), c) === held.coordinate);
  const candidate = retained ?? candidates[0];
  if (!candidate || (!retained && candidate.distanceBoard > captureBoard)) return null;
  const target = targets.get(candidate.stationaryId);
  return { candidate, target, coordinate: anchorCoordinate(target, candidate) };
}

// Candidate spans precede the other axis's correction. Use the final box for both.
function guide({ candidate, target, coordinate }, moved) {
  const vertical = candidate.axis === 'x';
  const other = vertical ? 'y' : 'x';
  const size = vertical ? 'height' : 'width';
  const start = Math.min(moved[other], target[other]);
  const end = Math.max(moved[other] + moved[size], target[other] + target[size]);
  return {
    ...candidate,
    start: { [candidate.axis]: coordinate, [other]: start },
    end: { [candidate.axis]: coordinate, [other]: end },
  };
}

/**
 * One experimental drag of axis-aligned selection boxes. Pointers and geometry
 * use board coordinates. Zoom is screen pixels per board unit. The returned
 * offset corrects the raw pointer displacement for this sample only.
 * Both pixel thresholds are inclusive. Cancellation ends this session.
 */
export function beginSceneSnapHysteresis({ selection, pointerDown, capturePx, releasePx }) {
  if (!Number.isFinite(capturePx) || !Number.isFinite(releasePx) || capturePx < 0 || releasePx < capturePx) {
    throw new RangeError('expected finite distances with 0 <= capturePx <= releasePx');
  }
  const { x: downX, y: downY } = pointerDown;
  checkCoordinates(downX, downY);
  const selected = snapshot(selection, MAX_SELECTION);
  const origin = selectionBounds(selected);
  let held = { x: null, y: null };

  return Object.freeze({
    preview({ pointer, zoom, stationaryBounds }) {
      if (!held) throw new Error('drag cancelled');
      if (!Number.isFinite(zoom) || zoom <= 0 || !Number.isFinite(releasePx / zoom)) {
        throw new RangeError('invalid zoom or tolerance conversion');
      }
      const { x: pointerX, y: pointerY } = pointer;
      checkCoordinates(pointerX, pointerY);
      const dx = pointerX - downX;
      const dy = pointerY - downY;
      const raw = bounds(origin.x + dx, origin.y + dy, origin.width, origin.height);
      const boxes = snapshot(stationaryBounds, MAX_TARGETS);
      const { candidates } = snapSelectionPreview({
        movingBounds: raw, stationaryBounds: boxes, selection: selected, zoom, tolerancePx: releasePx,
      });
      const targets = new Map(boxes.map(box => [box.id, box]));
      const captureBoard = capturePx / zoom;
      const x = choose(candidates.x, held.x, captureBoard, targets);
      const y = choose(candidates.y, held.y, captureBoard, targets);
      const offset = { x: x?.candidate.offset ?? 0, y: y?.candidate.offset ?? 0 };
      checkCoordinates(dx + offset.x, dy + offset.y);
      const moved = bounds(raw.x + offset.x, raw.y + offset.y, raw.width, raw.height);
      const guides = [x, y].filter(Boolean).map(match => guide(match, moved));
      held = { x, y };
      return { offset, guides };
    },

    cancel() {
      held = null;
      return { offset: { x: 0, y: 0 }, guides: [] };
    },
  });
}
