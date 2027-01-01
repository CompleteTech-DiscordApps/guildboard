const HANDLE_SIGNS = Object.freeze({
  nw: [-1, -1], n: [0, -1], ne: [1, -1],
  e: [1, 0], se: [1, 1], s: [0, 1],
  sw: [-1, 1], w: [-1, 0],
});

const isPoint = (value) => value && typeof value === 'object' &&
  Number.isFinite(value.x) && Number.isFinite(value.y);

function readRectangle(value, label, allowDegenerate = false) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new TypeError(`${label} must be a rectangle object`);
  }
  const { x, y, width, height, rotationRadians = 0 } = value;
  const invalidDimensions = allowDegenerate ? width < 0 || height < 0 : width <= 0 || height <= 0;
  if (![x, y, width, height, rotationRadians].every(Number.isFinite) || invalidDimensions) {
    throw new TypeError(`${label} must have finite coordinates, ${allowDegenerate ? 'non-negative' : 'positive'} dimensions, and finite rotationRadians`);
  }
  return { x, y, width, height, rotationRadians };
}

function classify(value, tolerance) {
  if (Math.abs(value) <= tolerance) return 'zero';
  return value < 0 ? 'negative' : 'positive';
}

/**
 * Observe a resize trace without changing geometry or choosing resize policy.
 * `handle` names the dragged handle in the baseline rectangle. Samples are
 * normalized rotated rectangles; each sample's same named handle is the
 * observed pointer position and its opposite handle is the observed anchor.
 * Coordinates within `tolerance` scene units of an axis are treated as zero.
 */
export function observeSceneShapeHandleCrossing({
  baseline,
  fixedAnchor,
  handle,
  samples,
  tolerance = 1e-9,
}) {
  const start = readRectangle(baseline, 'baseline');
  if (!isPoint(fixedAnchor)) throw new TypeError('fixedAnchor must contain finite x and y coordinates');
  if (!Object.hasOwn(HANDLE_SIGNS, handle)) throw new TypeError('handle must name a supported rectangle handle');
  if (!Array.isArray(samples)) throw new TypeError('samples must be an array');
  if (!Number.isFinite(tolerance) || tolerance < 0) throw new TypeError('tolerance must be a non-negative finite number');

  const cosine = Math.cos(start.rotationRadians);
  const sine = Math.sin(start.rotationRadians);
  const project = (point) => {
    const dx = point.x - fixedAnchor.x;
    const dy = point.y - fixedAnchor.y;
    return { x: cosine * dx + sine * dy, y: -sine * dx + cosine * dy };
  };
  const [handleX, handleY] = HANDLE_SIGNS[handle];
  const sides = { x: null, y: null };
  const trace = [];
  const discontinuities = [];

  Array.from(samples).forEach((sample, index) => {
    if (sample == null) {
      sides.x = null;
      sides.y = null;
      const discontinuity = { index, kind: 'missing-sample' };
      trace.push({ index, observed: false, side: null, crossing: { x: 'unknown', y: 'unknown' } });
      discontinuities.push(discontinuity);
      return;
    }

    let rectangle;
    try {
      rectangle = readRectangle(sample, `samples[${index}]`, true);
    } catch {
      sides.x = null;
      sides.y = null;
      const discontinuity = { index, kind: 'invalid-sample' };
      trace.push({ index, observed: false, side: null, crossing: { x: 'unknown', y: 'unknown' } });
      discontinuities.push(discontinuity);
      return;
    }

    const sampleCosine = Math.cos(rectangle.rotationRadians);
    const sampleSine = Math.sin(rectangle.rotationRadians);
    const centerX = rectangle.x + rectangle.width / 2;
    const centerY = rectangle.y + rectangle.height / 2;
    const corners = [-1, 1].flatMap((horizontal) => [-1, 1].map((vertical) => {
      const localX = horizontal * rectangle.width / 2;
      const localY = vertical * rectangle.height / 2;
      return project({
        x: centerX + sampleCosine * localX - sampleSine * localY,
        y: centerY + sampleSine * localX + sampleCosine * localY,
      });
    }));
    const ranges = {
      x: [Math.min(...corners.map((point) => point.x)), Math.max(...corners.map((point) => point.x))],
      y: [Math.min(...corners.map((point) => point.y)), Math.max(...corners.map((point) => point.y))],
    };
    const farthest = (range) => Math.abs(range[0]) > Math.abs(range[1]) ? range[0] : range[1];
    const nearest = (range) => Math.abs(range[0]) < Math.abs(range[1]) ? range[0] : range[1];
    const projected = {
      x: handleX === 0 ? (ranges.x[0] + ranges.x[1]) / 2 : farthest(ranges.x),
      y: handleY === 0 ? (ranges.y[0] + ranges.y[1]) / 2 : farthest(ranges.y),
    };
    const anchorProjected = {
      x: handleX === 0 ? (ranges.x[0] + ranges.x[1]) / 2 : nearest(ranges.x),
      y: handleY === 0 ? (ranges.y[0] + ranges.y[1]) / 2 : nearest(ranges.y),
    };
    const pointer = {
      x: fixedAnchor.x + cosine * projected.x - sine * projected.y,
      y: fixedAnchor.y + sine * projected.x + cosine * projected.y,
    };
    const anchor = {
      x: fixedAnchor.x + cosine * anchorProjected.x - sine * anchorProjected.y,
      y: fixedAnchor.y + sine * anchorProjected.x + cosine * anchorProjected.y,
    };
    if (![pointer.x, pointer.y, anchor.x, anchor.y, projected.x, projected.y].every(Number.isFinite)) {
      sides.x = null;
      sides.y = null;
      const discontinuity = { index, kind: 'unrepresentable-sample' };
      trace.push({ index, observed: false, side: null, crossing: { x: 'unknown', y: 'unknown' } });
      discontinuities.push(discontinuity);
      return;
    }

    const xSide = classify(projected.x, tolerance);
    const ySide = classify(projected.y, tolerance);
    const crossing = {};
    for (const [axis, side] of [['x', xSide], ['y', ySide]]) {
      if (side === 'zero') {
        crossing[axis] = 'ambiguous';
      } else {
        crossing[axis] = sides[axis] === null ? 'reestablished' :
          (sides[axis] === side ? 'none' : 'crossed');
        sides[axis] = side;
      }
    }

    const dx = anchor.x - fixedAnchor.x;
    const dy = anchor.y - fixedAnchor.y;
    const distance = Math.hypot(dx, dy);
    if (![dx, dy, distance].every(Number.isFinite)) {
      sides.x = null;
      sides.y = null;
      const discontinuity = { index, kind: 'unrepresentable-sample' };
      trace.push({ index, observed: false, side: null, crossing: { x: 'unknown', y: 'unknown' } });
      discontinuities.push(discontinuity);
      return;
    }
    const anchorDisplacement = { x: dx, y: dy, distance };
    const anchorMoved = distance > tolerance;
    const record = {
      index,
      observed: true,
      pointer,
      projected,
      side: { x: xSide, y: ySide },
      crossing,
      anchorDisplacement,
    };
    trace.push(record);
    if (crossing.x === 'crossed' || crossing.y === 'crossed') {
      discontinuities.push({ index, kind: 'axis-crossing', axes: Object.keys(crossing).filter((axis) => crossing[axis] === 'crossed') });
    }
    if (anchorMoved) discontinuities.push({ index, kind: 'anchor-displacement', anchorDisplacement });
  });

  return { trace, discontinuities };
}
