/**
 * Compute the axis-aligned content extent of live, already measured rectangles.
 *
 * Bounds include the rotated rectangle geometry only. They do not inflate for
 * stroke width, and callers must supply measured text dimensions. This helper
 * intentionally does not apply viewport transforms or perform hit testing.
 *
 * @param {Array<{x:number,y:number,width:number,height:number,angle?:number,isDeleted?:boolean}>} elements
 * @returns {{minX:number,minY:number,maxX:number,maxY:number}|null}
 * @throws {TypeError|RangeError} when the collection or a live rectangle is invalid.
 */
export function sceneBounds(elements) {
  if (!Array.isArray(elements)) {
    throw new TypeError('elements must be an array');
  }

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let visible = false;

  for (const element of elements) {
    if (element?.isDeleted === true) continue;
    if (element === null || typeof element !== 'object' || Array.isArray(element)) {
      throw new TypeError('each live element must be an object');
    }

    const {x, y, width, height, angle = 0} = element;
    if (![x, y, width, height, angle].every(Number.isFinite)) {
      throw new RangeError('live element geometry must be finite numbers');
    }
    if (width < 0 || height < 0) {
      throw new RangeError('live element dimensions must be nonnegative');
    }

    const right = x + width;
    const bottom = y + height;
    const centerX = x + width / 2;
    const centerY = y + height / 2;
    if (![right, bottom, centerX, centerY].every(Number.isFinite)) {
      throw new RangeError('live element bounds overflow');
    }

    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const corners = [
      [x, y],
      [right, y],
      [right, bottom],
      [x, bottom],
    ];
    for (const [cornerX, cornerY] of corners) {
      const dx = cornerX - centerX;
      const dy = cornerY - centerY;
      const projectedX = centerX + dx * cos - dy * sin;
      const projectedY = centerY + dx * sin + dy * cos;
      if (!Number.isFinite(projectedX) || !Number.isFinite(projectedY)) {
        throw new RangeError('rotated live element bounds overflow');
      }
      minX = Math.min(minX, projectedX);
      minY = Math.min(minY, projectedY);
      maxX = Math.max(maxX, projectedX);
      maxY = Math.max(maxY, projectedY);
    }
    visible = true;
  }

  return visible ? {minX, minY, maxX, maxY} : null;
}
