import {scenePointAtClientAnchor} from '../canvas/viewport-roundtrip.mjs';

function finite(value, name) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new RangeError(`${name} must be a finite number`);
  }
  return value;
}

function rect(value, name) {
  if (value === null || typeof value !== 'object') {
    throw new RangeError(`${name} must be a rectangle`);
  }
  const result = {
    left: finite(value.left, `${name}.left`),
    top: finite(value.top, `${name}.top`),
    right: finite(value.right, `${name}.right`),
    bottom: finite(value.bottom, `${name}.bottom`),
  };
  if (result.right < result.left || result.bottom < result.top) {
    throw new RangeError(`${name} edges must be ordered`);
  }
  return result;
}

function insets(value = {}) {
  if (value === null || typeof value !== 'object') {
    throw new RangeError('contentInsets must be an object');
  }
  const result = {
    left: finite(value.left ?? 0, 'contentInsets.left'),
    top: finite(value.top ?? 0, 'contentInsets.top'),
    right: finite(value.right ?? 0, 'contentInsets.right'),
    bottom: finite(value.bottom ?? 0, 'contentInsets.bottom'),
  };
  if (Object.values(result).some((amount) => amount < 0)) {
    throw new RangeError('contentInsets must be nonnegative');
  }
  return result;
}

function contains(outer, inner) {
  return inner.left >= outer.left && inner.top >= outer.top &&
    inner.right <= outer.right && inner.bottom <= outer.bottom;
}

function intersects(a, b) {
  return a.right >= b.left && a.left <= b.right &&
    a.bottom >= b.top && a.top <= b.bottom;
}

function clippedEdges(object, visible) {
  const edges = [];
  if (object.left < visible.left) edges.push('left');
  if (object.right > visible.right) edges.push('right');
  if (object.top < visible.top) edges.push('top');
  if (object.bottom > visible.bottom) edges.push('bottom');
  return edges;
}

function offscreenDirections(object, visible) {
  const horizontal = object.right < visible.left ? 'left' :
    object.left > visible.right ? 'right' : null;
  const vertical = object.bottom < visible.top ? 'above' :
    object.top > visible.bottom ? 'below' : null;
  return [horizontal, vertical].filter(Boolean);
}

function descriptionFor(object, visible, options) {
  if (contains(visible, object)) return 'The object is fully visible.';
  if (contains(object, visible)) return 'The object surrounds the visible canvas.';
  if (intersects(object, visible)) {
    const edges = clippedEdges(object, visible);
    return `The object is clipped at the ${edges.join(' and ')} edge${edges.length === 1 ? '' : 's'}.`;
  }

  const directions = offscreenDirections(object, visible);
  let result = `The object is offscreen ${directions.join(' and ')}.`;
  if (options.includeDistance) {
    const dx = object.right < visible.left ? visible.left - object.right :
      object.left > visible.right ? object.left - visible.right : 0;
    const dy = object.bottom < visible.top ? visible.top - object.bottom :
      object.top > visible.bottom ? object.top - visible.bottom : 0;
    const distance = Math.round(Math.hypot(dx, dy));
    result = `${result.slice(0, -1)}, about ${distance} ${options.distanceUnit} away.`;
  }
  return result;
}

/**
 * Describe object bounds against the inset-adjusted visible scene rectangle.
 * This is geometry-only output; it never returns object keys or changes focus.
 */
export function describeViewportLocation({
  observation,
  clientRect: clientRectInput,
  contentInsets: contentInsetsInput = {},
  objects = [],
  access = 'available',
  includeDistance = false,
  distanceUnit,
} = {}) {
  if (access !== 'available' && access !== 'withdrawn') {
    throw new RangeError('access must be available or withdrawn');
  }
  if (access === 'withdrawn') return [];
  if (!Array.isArray(objects)) throw new RangeError('objects must be an array');
  if (typeof includeDistance !== 'boolean') {
    throw new RangeError('includeDistance must be a boolean');
  }
  if (includeDistance && (typeof distanceUnit !== 'string' || distanceUnit.trim() === '')) {
    throw new RangeError('distanceUnit is required when includeDistance is true');
  }

  const client = rect(clientRectInput, 'clientRect');
  const inset = insets(contentInsetsInput);
  const content = {
    left: client.left + inset.left,
    top: client.top + inset.top,
    right: client.right - inset.right,
    bottom: client.bottom - inset.bottom,
  };
  if (content.right < content.left || content.bottom < content.top) {
    throw new RangeError('contentInsets must leave a nonnegative visible rectangle');
  }
  const sceneTopLeft = scenePointAtClientAnchor({
    ...observation,
    clientAnchor: {x: content.left, y: content.top},
  });
  const sceneBottomRight = scenePointAtClientAnchor({
    ...observation,
    clientAnchor: {x: content.right, y: content.bottom},
  });
  const sceneRect = {
    left: sceneTopLeft.x,
    top: sceneTopLeft.y,
    right: sceneBottomRight.x,
    bottom: sceneBottomRight.y,
  };

  return objects.flatMap((entry) => {
    if (entry?.hidden === true) return [];
    const bounds = rect(entry?.bounds, 'object.bounds');
    return [descriptionFor(bounds, sceneRect, {includeDistance, distanceUnit})];
  });
}
