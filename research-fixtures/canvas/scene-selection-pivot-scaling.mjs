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

// Every finite binary64 value is an integer multiple of 2^-1074. Scale in
// two halves to avoid overflow: a non-integer has magnitude below 2^52.
function ticks(value) {
  if (Number.isInteger(value)) return BigInt(value) << 1074n;
  const halfway = value * 2 ** 537;
  if (Number.isInteger(halfway)) return BigInt(halfway) << 537n;
  return BigInt(halfway * 2 ** 537);
}

// Round a fraction of ticks once, to 53 significant bits (or whole ticks
// for subnormals). At a midpoint choose the even significand.
function roundTicks(n, d = 1n) {
  if (n < 0n) return -roundTicks(-n, d);
  const shift = Math.max(0, (n / d).toString(2).length - 53);
  const step = d << BigInt(shift);
  let significand = n / step;
  const twiceRemainder = 2n * (n % step);
  if (twiceRemainder > step || (twiceRemainder === step && significand % 2n === 1n)) {
    significand++;
  }
  return Number(significand) * 2 ** (shift - 1074);
}

function ratio(bound, size) {
  const scale = bound / size;
  if (!positive(scale)) throw new RangeError('unrepresentable scale bounds');
  return { scale, n: ticks(bound), d: ticks(size) };
}

// Distinct ratios can round to the same scale. Use their original values
// for the intersection, ties, request and transform.
function compare(a, b) {
  return a.n * b.d - b.n * a.d;
}

function scaleInterval(members, size, lower, upper) {
  const ranges = members.map(box => {
    if (!positive(box[lower]) || !positive(box[upper]) || box[lower] > box[upper]) {
      throw new RangeError(`invalid ${size} bounds`);
    }
    return { id: box.id, min: ratio(box[lower], box[size]), max: ratio(box[upper], box[size]) };
  });
  const min = ranges.map(r => r.min).reduce((a, b) => compare(a, b) > 0n ? a : b);
  const max = ranges.map(r => r.max).reduce((a, b) => compare(a, b) < 0n ? a : b);
  const minIds = ranges.filter(r => compare(r.min, min) === 0n).map(r => r.id);
  const maxIds = ranges.filter(r => compare(r.max, max) === 0n).map(r => r.id);
  return { min, max, minIds, maxIds };
}

function describeInterval({ min, max, minIds, maxIds }) {
  return { min: min.scale, max: max.scale, minIds: [...minIds], maxIds: [...maxIds] };
}

function clamp(request, { min, max, minIds, maxIds }) {
  const target = ratio(request, 1);
  if (compare(target, min) < 0n) return { ...min, ids: [...minIds] };
  if (compare(target, max) > 0n) return { ...max, ids: [...maxIds] };
  return { ...target, ids: [] };
}

function fixedEdge(members, start, size, far) {
  if (!far) return ticks(Math.min(...members.map(box => box[start])));
  // Rounding the sums first can turn an interior edge into a pivot.
  return members.map(box => ticks(box[start]) + ticks(box[size])).reduce((a, b) => a > b ? a : b);
}

// Transform every start from the same exact pivot. Sizes scale about zero.
function scaled(value, { n, d }, pivot = 0n) {
  if (n === d) return value;
  return roundTicks(pivot * d + (ticks(value) - pivot) * n, d);
}

/**
 * Capture a synthetic group and its fixed corner opposite the moving handle.
 * Each preview takes two independent, positive scale factors relative to this
 * capture. A valid box may start outside its supplied target size bounds.
 * Intervals name all tied endpoints. clampedBy lists only the IDs that forced a clamp.
 * The returned numbers are rounded. Distinct limits can display the same
 * scale, and adding a rounded size to a rounded start can lose precision
 * when reconstructing the fixed edge.
 */
export function captureSelectionPivotScaling(boxes, fixedCorner) {
  if (!CORNERS.includes(fixedCorner)) throw new TypeError('invalid fixed corner');
  const members = captureBoxes(boxes);
  const intervals = {
    x: scaleInterval(members, 'width', 'minWidth', 'maxWidth'),
    y: scaleInterval(members, 'height', 'minHeight', 'maxHeight'),
  };
  const conflicts = ['x', 'y'].filter(axis => compare(intervals[axis].min, intervals[axis].max) > 0n);
  const pivot = {
    x: fixedEdge(members, 'x', 'width', fixedCorner.endsWith('right')),
    y: fixedEdge(members, 'y', 'height', fixedCorner.startsWith('bottom')),
  };

  function preview(scaleX, scaleY) {
    if (!positive(scaleX) || !positive(scaleY)) {
      throw new RangeError('both scales must be positive and finite');
    }
    if (conflicts.length) return { ok: false, reason: 'incompatible-bounds', axes: [...conflicts] };

    const x = clamp(scaleX, intervals.x);
    const y = clamp(scaleY, intervals.y);
    const resized = members.map(box => {
      const result = {
        id: box.id,
        x: scaled(box.x, x, pivot.x),
        y: scaled(box.y, y, pivot.y),
        width: scaled(box.width, x),
        height: scaled(box.height, y),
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

  return {
    pivot: { x: roundTicks(pivot.x), y: roundTicks(pivot.y) },
    intervals: { x: describeInterval(intervals.x), y: describeInterval(intervals.y) },
    preview,
  };
}
