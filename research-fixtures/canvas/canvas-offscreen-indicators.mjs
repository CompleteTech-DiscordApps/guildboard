import {describeViewportLocation} from '../t7-keyboard-focus/viewport-locator.mjs';

const DIRECTIONS = [
  'above', 'above-right', 'right', 'below-right',
  'below', 'below-left', 'left', 'above-left',
];

function finite(value, name) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new RangeError(`${name} must be a finite number`);
  }
  return value;
}

function usableRect(clientRect, contentInsets = {}) {
  if (clientRect === null || typeof clientRect !== 'object') {
    throw new RangeError('clientRect must be a rectangle');
  }
  const left = finite(clientRect.left, 'clientRect.left');
  const top = finite(clientRect.top, 'clientRect.top');
  const right = finite(clientRect.right, 'clientRect.right');
  const bottom = finite(clientRect.bottom, 'clientRect.bottom');
  if (right < left || bottom < top) throw new RangeError('clientRect edges must be ordered');
  if (contentInsets === null || typeof contentInsets !== 'object') {
    throw new RangeError('contentInsets must be an object');
  }
  const inset = {};
  for (const side of ['left', 'top', 'right', 'bottom']) {
    inset[side] = finite(contentInsets[side] ?? 0, `contentInsets.${side}`);
    if (inset[side] < 0) throw new RangeError('contentInsets must be nonnegative');
  }
  return {
    left: left + inset.left,
    top: top + inset.top,
    right: right - inset.right,
    bottom: bottom - inset.bottom,
  };
}

function directionFor(dx, dy) {
  const angle = (Math.atan2(dy, dx) * 180 / Math.PI + 360) % 360;
  const index = Math.round(angle / 45) % 8;
  return ['right', 'below-right', 'below', 'below-left', 'left', 'above-left', 'above', 'above-right'][index];
}

function edgeIntersection(center, target, visible) {
  const dx = target.x - center.x;
  const dy = target.y - center.y;
  const halfWidth = (visible.right - visible.left) / 2;
  const halfHeight = (visible.bottom - visible.top) / 2;
  const tx = dx === 0 ? Infinity : halfWidth / Math.abs(dx);
  const ty = dy === 0 ? Infinity : halfHeight / Math.abs(dy);
  const scale = Math.min(tx, ty);
  const round = (value) => Number(value.toFixed(3));
  return {x: round(center.x + dx * scale), y: round(center.y + dy * scale)};
}

/**
 * Project wholly offscreen live selections to the usable viewport edge.
 * This is a bounded geometry fixture: it does not mutate selection or pan.
 */
export function projectOffscreenIndicators({
  observation,
  clientRect,
  contentInsets = {},
  selections = [],
} = {}) {
  if (!Array.isArray(selections)) throw new RangeError('selections must be an array');
  const visible = usableRect(clientRect, contentInsets);
  if (visible.right <= visible.left || visible.bottom <= visible.top) return [];

  const live = selections.filter((selection) => selection?.hidden !== true);
  const descriptions = describeViewportLocation({
    observation,
    clientRect,
    contentInsets,
    objects: live,
  });
  const center = {
    x: (visible.left + visible.right) / 2,
    y: (visible.top + visible.bottom) / 2,
  };
  const grouped = new Map();

  live.forEach((selection, index) => {
    if (!descriptions[index]?.startsWith('The object is offscreen ')) return;
    const bounds = selection.bounds;
    const {scrollX, scrollY, zoom} = observation.viewport;
    const target = {
      x: observation.editorOffset.x + ((bounds.left + bounds.right) / 2 + scrollX) * zoom,
      y: observation.editorOffset.y + ((bounds.top + bounds.bottom) / 2 + scrollY) * zoom,
    };
    const direction = directionFor(target.x - center.x, target.y - center.y);
    const point = edgeIntersection(center, target, visible);
    const key = `${direction}:${point.x}:${point.y}`;
    const entry = grouped.get(key) ?? {direction, point, count: 0};
    entry.count += 1;
    grouped.set(key, entry);
  });

  const order = new Map(DIRECTIONS.map((direction, index) => [direction, index]));
  return [...grouped.values()]
    .sort((a, b) => order.get(a.direction) - order.get(b.direction) ||
      a.point.y - b.point.y || a.point.x - b.point.x)
    .map(({direction, point, count}) => ({
      direction,
      point,
      count,
      text: `${direction}; ${count} selected object${count === 1 ? '' : 's'}`,
    }));
}
