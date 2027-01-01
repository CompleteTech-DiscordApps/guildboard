// Synthetic boxes only. Keep the experiment within ADR 0200's candidate compound size.
const MAX_BOXES = 100;
const FIELDS = [
  'id', 'x', 'y', 'width', 'height', 'minWidth', 'maxWidth', 'minHeight', 'maxHeight',
];
const CORNERS = ['top-left', 'top-right', 'bottom-left', 'bottom-right'];

function positive(value) {
  return Number.isFinite(value) && value > 0;
}

function checkGeometry({ x, y, width, height }) {
  if (!Number.isFinite(x) || !Number.isFinite(y) ||
      !Number.isFinite(x + width) || !Number.isFinite(y + height) ||
      x + width <= x || y + height <= y) {
    throw new RangeError('box geometry must have finite, distinct edges');
  }
}

function captureBoxes(boxes) {
  if (!Array.isArray(boxes) || boxes.length < 1 || boxes.length > MAX_BOXES) {
    throw new RangeError(`expected 1 to ${MAX_BOXES} boxes`);
  }
  const ids = new Set();
  const members = [];
  for (let index = 0; index < boxes.length; index++) {
    const box = boxes[index];
    if (!box || typeof box !== 'object' || Array.isArray(box) ||
        Object.keys(box).some(key => !FIELDS.includes(key))) {
      throw new TypeError('expected an axis-aligned box with size bounds');
    }
    const member = { ...box };
    const { id, width, height } = member;
    if (typeof id !== 'string' || !id || id.length > 64 || ids.has(id)) {
      throw new TypeError('expected unique box IDs of 1 to 64 characters');
    }
    if (!positive(width) || !positive(height)) {
      throw new RangeError('box dimensions must be positive and finite');
    }
    checkGeometry(member);
    ids.add(id);
    members.push(member);
  }
  return members;
}

// A common scale fits every member exactly when it lies in every member's interval.
function scaleInterval(members, size, lower, upper) {
  const ranges = members.map(box => {
    if (!positive(box[lower]) || !positive(box[upper]) || box[lower] > box[upper]) {
      throw new RangeError(`invalid ${size} bounds`);
    }
    const min = box[lower] / box[size];
    const max = box[upper] / box[size];
    if (!positive(min) || !positive(max)) throw new RangeError('unrepresentable scale bounds');
    return { id: box.id, min, max };
  });
  const min = Math.max(...ranges.map(range => range.min));
  const max = Math.min(...ranges.map(range => range.max));
  const minIds = ranges.filter(range => range.min === min).map(range => range.id);
  const maxIds = ranges.filter(range => range.max === max).map(range => range.id);
  return { min, max, minIds, maxIds };
}

function clamp(request, { min, max, minIds, maxIds }) {
  if (request < min) return { scale: min, ids: [...minIds] };
  if (request > max) return { scale: max, ids: [...maxIds] };
  return { scale: request, ids: [] };
}

function scaledSize(size, min, max, scale) {
  // Preserve supplied endpoints even when the ratio rounds (e.g. 29 / 100 * 100).
  if (scale === min / size) return min;
  if (scale === max / size) return max;
  return size * scale;
}

function scaledStart(start, size, pivot, scale, newSize) {
  if (scale === 1) return start;
  if (start + size === pivot) return pivot - newSize;
  return pivot + (start - pivot) * scale;
}

/**
 * Capture a synthetic group and its fixed corner opposite the moving handle.
 * Each preview takes two independent, positive scale factors relative to this
 * capture. A valid box may start outside its supplied target size bounds.
 * Intervals name all tied endpoints. clampedBy lists only the IDs that forced a clamp.
 */
export function captureSelectionPivotScaling(boxes, fixedCorner) {
  if (!CORNERS.includes(fixedCorner)) throw new TypeError('invalid fixed corner');
  const members = captureBoxes(boxes);
  const intervals = {
    x: scaleInterval(members, 'width', 'minWidth', 'maxWidth'),
    y: scaleInterval(members, 'height', 'minHeight', 'maxHeight'),
  };
  const conflicts = ['x', 'y'].filter(axis => intervals[axis].min > intervals[axis].max);
  const pivot = {
    x: fixedCorner.endsWith('left')
      ? Math.min(...members.map(box => box.x))
      : Math.max(...members.map(box => box.x + box.width)),
    y: fixedCorner.startsWith('top')
      ? Math.min(...members.map(box => box.y))
      : Math.max(...members.map(box => box.y + box.height)),
  };

  function preview(scaleX, scaleY) {
    if (!positive(scaleX) || !positive(scaleY)) {
      throw new RangeError('both scales must be positive and finite');
    }
    if (conflicts.length) return { ok: false, reason: 'incompatible-bounds', axes: [...conflicts] };

    const x = clamp(scaleX, intervals.x);
    const y = clamp(scaleY, intervals.y);
    const resized = members.map(box => {
      const width = scaledSize(box.width, box.minWidth, box.maxWidth, x.scale);
      const height = scaledSize(box.height, box.minHeight, box.maxHeight, y.scale);
      const result = {
        id: box.id,
        x: scaledStart(box.x, box.width, pivot.x, x.scale, width),
        y: scaledStart(box.y, box.height, pivot.y, y.scale, height),
        width,
        height,
      };
      checkGeometry(result);
      return result;
    });
    return {
      ok: true,
      scale: { x: x.scale, y: y.scale },
      clampedBy: { x: x.ids, y: y.ids },
      boxes: resized,
    };
  }

  return { pivot: { ...pivot }, intervals: structuredClone(intervals), preview };
}
