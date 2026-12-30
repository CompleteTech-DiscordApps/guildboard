const AXES = Object.freeze({
  x: Object.freeze({anchors: Object.freeze(['left', 'center', 'right']), ranks: Object.freeze({left: 0, center: 1, right: 2})}),
  y: Object.freeze({anchors: Object.freeze(['top', 'center', 'bottom']), ranks: Object.freeze({top: 0, center: 1, bottom: 2})}),
});

function compareText(left, right) {
  return left < right ? -1 : left > right ? 1 : 0;
}

function validateBounds(value, label) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new TypeError(`${label} must be a bounds object`);
  }
  const {x, y, width, height} = value;
  if (![x, y, width, height].every(Number.isFinite) || width < 0 || height < 0
    || !Number.isFinite(x + width) || !Number.isFinite(y + height)) {
    throw new TypeError(`${label} must contain finite coordinates and non-negative dimensions`);
  }
  return {x, y, width, height};
}

function anchorValues(bounds, axis) {
  const start = bounds[axis];
  const size = axis === 'x' ? bounds.width : bounds.height;
  return axis === 'x'
    ? {left: start, center: start + size / 2, right: start + size}
    : {top: start, center: start + size / 2, bottom: start + size};
}

function secondaryRange(bounds, axis) {
  if (axis === 'x') return [bounds.y, bounds.y + bounds.height];
  return [bounds.x, bounds.x + bounds.width];
}

function makeCandidate(axis, moving, stationary, movingAnchor, stationaryAnchor, offset) {
  const [movingStart, movingEnd] = secondaryRange(moving, axis);
  const [stationaryStart, stationaryEnd] = secondaryRange(stationary, axis);
  const low = Math.min(movingStart, stationaryStart);
  const high = Math.max(movingEnd, stationaryEnd);
  const coordinate = anchorValues(moving, axis)[movingAnchor] + offset;
  const guide = axis === 'x'
    ? {start: {x: coordinate, y: low}, end: {x: coordinate, y: high}}
    : {start: {x: low, y: coordinate}, end: {x: high, y: coordinate}};
  return {
    axis,
    offset,
    distanceBoard: Math.abs(offset),
    movingAnchor,
    stationaryAnchor,
    stationaryId: stationary.id,
    start: guide.start,
    end: guide.end,
  };
}

function compareCandidates(axis, left, right) {
  return left.distanceBoard - right.distanceBoard
    || compareText(left.stationaryId, right.stationaryId)
    || AXES[axis].ranks[left.movingAnchor] - AXES[axis].ranks[right.movingAnchor]
    || AXES[axis].ranks[left.stationaryAnchor] - AXES[axis].ranks[right.stationaryAnchor]
    || left.offset - right.offset;
}

/**
 * Build a research-only, immutable selection preview with optional alignment
 * guides. Bounds and tolerance are in board units and screen pixels respectively.
 */
export function snapSelectionPreview({
  movingBounds,
  stationaryBounds,
  selection,
  zoom,
  tolerancePx,
  bypass = false,
} = {}) {
  const moving = validateBounds(movingBounds, 'movingBounds');
  if (!Array.isArray(stationaryBounds) || !Array.isArray(selection)) {
    throw new TypeError('stationaryBounds and selection must be arrays');
  }
  if (!Number.isFinite(zoom) || zoom <= 0) throw new TypeError('zoom must be a positive finite number');
  if (!Number.isFinite(tolerancePx) || tolerancePx < 0) {
    throw new TypeError('tolerancePx must be a non-negative finite number');
  }
  if (typeof bypass !== 'boolean') throw new TypeError('bypass must be a boolean');

  const movingIds = new Set();
  const selectedBounds = selection.map((element, index) => {
    if (element === null || typeof element !== 'object' || Array.isArray(element)) {
      throw new TypeError(`selection[${index}] must be an element object`);
    }
    if (typeof element.id !== 'string' || element.id.length === 0) {
      throw new TypeError(`selection[${index}].id must be a non-empty string`);
    }
    movingIds.add(element.id);
    return validateBounds(element, `selection[${index}]`);
  });
  if (selection.length !== selectedBounds.length) throw new TypeError('selection is invalid');

  const stationaryIds = new Set();
  const stationary = stationaryBounds.map((item, index) => {
    if (item === null || typeof item !== 'object' || Array.isArray(item)) {
      throw new TypeError(`stationaryBounds[${index}] must be a bounds object`);
    }
    if (typeof item.id !== 'string' || item.id.length === 0) {
      throw new TypeError(`stationaryBounds[${index}].id must be a non-empty string`);
    }
    if (stationaryIds.has(item.id)) throw new TypeError(`stationaryBounds contains duplicate ID ${item.id}`);
    stationaryIds.add(item.id);
    if (item.isDeleted !== undefined && typeof item.isDeleted !== 'boolean') {
      throw new TypeError(`stationaryBounds[${index}].isDeleted must be a boolean`);
    }
    return {...validateBounds(item, `stationaryBounds[${index}]`), id: item.id, isDeleted: item.isDeleted === true};
  }).filter(item => !item.isDeleted && !movingIds.has(item.id));

  const toleranceBoard = tolerancePx / zoom;
  const candidates = {x: [], y: []};
  if (!bypass) {
    for (const axis of ['x', 'y']) {
      const movingAnchors = anchorValues(moving, axis);
      for (const target of stationary) {
        const stationaryAnchors = anchorValues(target, axis);
        for (const movingAnchor of AXES[axis].anchors) {
          for (const stationaryAnchor of AXES[axis].anchors) {
            const offset = stationaryAnchors[stationaryAnchor] - movingAnchors[movingAnchor];
            const distanceBoard = Math.abs(offset);
            if (distanceBoard <= toleranceBoard) {
              candidates[axis].push(makeCandidate(axis, moving, target, movingAnchor, stationaryAnchor, offset));
            }
          }
        }
      }
      candidates[axis].sort((left, right) => compareCandidates(axis, left, right));
    }
  }

  const chosen = {
    x: candidates.x[0] ?? null,
    y: candidates.y[0] ?? null,
  };
  const offset = {x: chosen.x?.offset ?? 0, y: chosen.y?.offset ?? 0};
  const translated = {...moving, x: moving.x + offset.x, y: moving.y + offset.y};
  const guides = [chosen.x, chosen.y].filter(Boolean).map(candidate => {
    const target = stationary.find(item => item.id === candidate.stationaryId);
    const {start, end} = makeCandidate(candidate.axis, translated, target,
      candidate.movingAnchor, candidate.stationaryAnchor, 0);
    return {...candidate, start, end};
  });
  return {
    offset,
    toleranceBoard,
    candidates,
    guides,
    selection: selection.map((element, index) => ({
      ...element,
      x: selectedBounds[index].x + offset.x,
      y: selectedBounds[index].y + offset.y,
    })),
  };
}
