// Synthetic fixture limits, independent of stored scene or selection policy.
const MAX_BOUNDS = 10_000;
const MAX_COMPARISONS = 65_536;

function readBounds(items) {
  if (!Array.isArray(items)) throw new TypeError('expected an array of bounds');
  if (items.length > MAX_BOUNDS) throw new RangeError('too many bounds');
  const ids = new Set();
  const boxes = [];
  for (const item of items) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new TypeError('expected a bounds object');
    }
    const { id, x, y, width, height, isDeleted = false } = item;
    if (typeof id !== 'string' || !id.length || ids.has(id)) {
      throw new TypeError('bounds need unique nonempty IDs');
    }
    if (typeof isDeleted !== 'boolean') throw new TypeError('isDeleted must be boolean');
    if (![x, y, width, height].every(v => Number.isFinite(v) && Math.abs(v) <= 1_000_000)
        || width < 0 || height < 0) {
      throw new RangeError('invalid scene bounds');
    }
    ids.add(id);
    if (!isDeleted) boxes.push({ id, x: [x, x + width], y: [y, y + height] });
  }
  return { boxes, ids };
}

function selectionBlock(selection) {
  const block = { x: [Infinity, -Infinity], y: [Infinity, -Infinity] };
  for (const box of selection) {
    for (const axis of ['x', 'y']) {
      block[axis][0] = Math.min(block[axis][0], box[axis][0]);
      block[axis][1] = Math.max(block[axis][1], box[axis][1]);
    }
  }
  return block;
}

function bracket(axis, block, stationary) {
  const cross = axis === 'x' ? 'y' : 'x';
  const [start, end] = block[axis];
  const [low, high] = block[cross];
  const before = [];
  const after = [];
  const cuts = new Set();
  let minShift = -Infinity;
  let maxShift = Infinity;
  for (const box of stationary) {
    const min = Math.max(low, box[cross][0]);
    const max = Math.min(high, box[cross][1]);
    if (min >= max) continue;
    const [from, to] = box[axis];
    if (to <= start) {
      before.push({ id: box.id, edge: to, clearance: start - to, min, max });
      minShift = Math.max(minShift, to - start);
    } else if (from >= end) {
      after.push({ id: box.id, edge: from, clearance: from - end, min, max });
      maxShift = Math.min(maxShift, from - end);
    } else continue;
    cuts.add(min);
    cuts.add(max);
  }
  // Between consecutive cuts the same faces are visible on either side.
  if (!before.length || !after.length) return null;
  const comparisons = (cuts.size - 1) * (before.length + after.length);
  return { axis, start, end, before, after, cuts, minShift, maxShift, comparisons };
}

function nearest(faces, low, high) {
  let best;
  for (const face of faces) {
    if (face.max <= low || face.min >= high) continue;
    if (!best || face.clearance < best.clearance
        || (face.clearance === best.clearance && face.id < best.id)) {
      best = face;
    }
  }
  return best;
}

function wins(candidate, best) {
  if (!best) return true;
  const distance = Math.abs(candidate.shift) - Math.abs(best.shift);
  if (distance !== 0) return distance < 0;
  if (candidate.axis !== best.axis) return candidate.axis === 'x';
  if (candidate.first.id !== best.first.id) return candidate.first.id < best.first.id;
  return candidate.last.id < best.last.id;
}

function guidesFor({ axis, start, end, first, last, shift, low, high }) {
  const cross = (low + high) / 2;
  const point = value => axis === 'x' ? { x: value, y: cross } : { x: cross, y: value };
  const gap = (first.clearance + last.clearance) / 2;
  return [
    { axis, stationaryId: first.id, gap, start: point(first.edge), end: point(start + shift) },
    { axis, stationaryId: last.id, gap, start: point(end + shift), end: point(last.edge) },
  ];
}

/**
 * Preview one equal-gap snap. Supply axis-aligned {id, x, y, width, height}
 * bounds at the current drag position in selection. stationaryBounds may
 * include their old positions. All coordinates and sizes are bounded by 1e6.
 * The offset is an additional scene translation for the entire selection,
 * within tolerancePx at the supplied zoom. Guides span the two equal gaps.
 * Prefer least movement, then x, then the two facing IDs in code-unit order.
 * A comparison tests one face against one perpendicular strip. Up to 10,000
 * bounds per input and 65,536 comparisons across both axes are supported.
 */
export function previewSelectionSnapSpacing({
  selection, stationaryBounds, zoom, tolerancePx, maxComparisons = MAX_COMPARISONS,
} = {}) {
  if (!Number.isFinite(zoom) || zoom <= 0) throw new RangeError('zoom must be finite and positive');
  if (!Number.isFinite(tolerancePx) || tolerancePx < 0) throw new RangeError('invalid tolerancePx');
  if (!Number.isSafeInteger(maxComparisons) || maxComparisons < 0) {
    throw new RangeError('invalid maxComparisons');
  }
  const { boxes: moving, ids: movingIds } = readBounds(selection);
  if (!moving.length || moving.length !== selection.length) {
    throw new RangeError('selection must contain only live bounds and cannot be empty');
  }
  const stationary = readBounds(stationaryBounds).boxes.filter(box => !movingIds.has(box.id));
  const block = selectionBlock(moving);
  const axes = ['x', 'y'].map(axis => bracket(axis, block, stationary)).filter(Boolean);
  // Preflight both axes. A prefix of the search could give an order-dependent answer.
  const comparisons = axes.reduce((sum, projection) => sum + projection.comparisons, 0);
  const offset = { x: 0, y: 0 };
  if (comparisons > Math.min(maxComparisons, MAX_COMPARISONS)) {
    return { complete: false, reason: 'comparison-limit', comparisons: 0, offset, guides: [] };
  }

  const tolerance = tolerancePx / zoom;
  let best;
  for (const { axis, start, end, before, after, cuts, minShift, maxShift } of axes) {
    const edges = [...cuts].sort((a, b) => a - b);
    for (let i = 1; i < edges.length; i++) {
      const low = edges[i - 1];
      const high = edges[i];
      const first = nearest(before, low, high);
      const last = nearest(after, low, high);
      if (!first || !last) continue;
      // A shift adds to one clearance and subtracts from the other. The whole
      // block must fit, including parts outside this strip.
      const shift = (last.clearance - first.clearance) / 2;
      if (Math.abs(shift) > tolerance || shift < minShift || shift > maxShift) continue;
      const candidate = { axis, start, end, first, last, shift, low, high };
      if (wins(candidate, best)) {
        best = candidate;
      } else if (best.first === first && best.last === last && best.high === low) {
        // Center guides across contiguous strips with the same neighbours.
        best.high = high;
      }
    }
  }
  if (best) offset[best.axis] = best.shift;
  return { complete: true, comparisons, offset, guides: best ? guidesFor(best) : [] };
}
