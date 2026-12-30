/**
 * Build a detached paste-placement preview from an already-remapped selection.
 * `anchor` and `target` are board coordinates; their difference moves each
 * element's board-space origin while leaving local geometry and references intact.
 * A null result means at least one translated origin is outside `bounds`.
 */
export function previewPastePlacement(selection, anchor, target, bounds) {
  if (!Array.isArray(selection)) throw new TypeError('selection must be an array');

  const point = (value, name) => {
    if (!value || typeof value !== 'object' ||
        !Number.isFinite(value.x) || !Number.isFinite(value.y)) {
      throw new TypeError(`${name} must have finite x and y coordinates`);
    }
  };
  point(anchor, 'anchor');
  point(target, 'target');
  if (!bounds || typeof bounds !== 'object' ||
      !Number.isFinite(bounds.minX) || !Number.isFinite(bounds.minY) ||
      !Number.isFinite(bounds.maxX) || !Number.isFinite(bounds.maxY)) {
    throw new TypeError('bounds must have finite minX, minY, maxX and maxY coordinates');
  }
  if (bounds.minX > bounds.maxX || bounds.minY > bounds.maxY) {
    throw new RangeError('bounds minimums must not exceed their maximums');
  }

  const dx = target.x - anchor.x;
  const dy = target.y - anchor.y;
  const preview = [];
  for (const element of selection) {
    if (!element || typeof element !== 'object' ||
        !Number.isFinite(element.x) || !Number.isFinite(element.y)) {
      throw new TypeError('every selected element must have finite x and y coordinates');
    }
    const x = element.x + dx;
    const y = element.y + dy;
    if (!Number.isFinite(x) || !Number.isFinite(y) ||
        x < bounds.minX || x > bounds.maxX || y < bounds.minY || y > bounds.maxY) {
      return null;
    }
    preview.push({...structuredClone(element), x, y});
  }
  return preview;
}
