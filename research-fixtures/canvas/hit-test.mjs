/**
 * Return the frontmost live element hit by a board-space point.
 *
 * The input is an already validated canonical schema-v1 scene. Rectangles,
 * diamonds and ellipses use their geometric interiors; text stays inside its
 * rotated box. Lines, arrows and freehand use nearest polyline segments with
 * the supplied board-space tolerance. Arrowheads are intentionally ignored:
 * hit testing the centerline is a stable geometric approximation and avoids
 * depending on renderer-specific arrowhead construction.
 */
export function hitTestPoint(scene, point, tolerance) {
  if (!Array.isArray(scene)) throw new TypeError('scene must be an array');
  if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) {
    throw new TypeError('point must have finite x and y coordinates');
  }
  if (!Number.isFinite(tolerance) || tolerance < 0) {
    throw new TypeError('tolerance must be a finite non-negative number');
  }

  const ordered = scene
    .filter((element) => !element.isDeleted)
    .slice()
    .sort((a, b) => a.index < b.index ? -1 : a.index > b.index ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

  for (let i = ordered.length - 1; i >= 0; i -= 1) {
    const element = ordered[i];
    if (containsPoint(element, point, tolerance)) return element.id;
  }
  return null;
}

function containsPoint(element, point, tolerance) {
  const centerX = element.x + element.width / 2;
  const centerY = element.y + element.height / 2;
  const dx = point.x - centerX;
  const dy = point.y - centerY;
  const angle = element.angle ?? 0;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  // Rotate the query by the inverse of the element's rotation.
  const localX = dx * cos + dy * sin + element.width / 2;
  const localY = -dx * sin + dy * cos + element.height / 2;

  if (element.type === 'rectangle' || element.type === 'text') {
    return localX >= -tolerance && localX <= element.width + tolerance &&
      localY >= -tolerance && localY <= element.height + tolerance;
  }
  if (element.type === 'diamond') {
    const nx = Math.abs((localX - element.width / 2) / (element.width / 2));
    const ny = Math.abs((localY - element.height / 2) / (element.height / 2));
    if (nx + ny <= 1) return true;
    return polygonEdgeDistance(localX, localY, [
      [element.width / 2, 0], [element.width, element.height / 2],
      [element.width / 2, element.height], [0, element.height / 2],
    ]) <= tolerance;
  }
  if (element.type === 'ellipse') {
    const rx = element.width / 2;
    const ry = element.height / 2;
    const nx = (localX - rx) / rx;
    const ny = (localY - ry) / ry;
    if (nx * nx + ny * ny <= 1) return true;
    return ellipseEdgeDistance(localX, localY, rx, ry) <= tolerance;
  }
  if (element.type === 'line' || element.type === 'arrow' || element.type === 'freedraw') {
    const points = element.points.map(([x, y]) => [element.x + x, element.y + y]);
    return polylineDistance(element.x + localX, element.y + localY, points) <= tolerance;
  }
  return false;
}

function segmentDistance(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const lengthSquared = dx * dx + dy * dy;
  if (lengthSquared === 0) return Math.hypot(px - ax, py - ay);
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lengthSquared));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

function polylineDistance(x, y, points) {
  if (points.length === 1) return Math.hypot(x - points[0][0], y - points[0][1]);
  let nearest = Infinity;
  for (let i = 1; i < points.length; i += 1) {
    nearest = Math.min(nearest, segmentDistance(x, y, ...points[i - 1], ...points[i]));
  }
  return nearest;
}

function polygonEdgeDistance(x, y, vertices) {
  let nearest = Infinity;
  for (let i = 0; i < vertices.length; i += 1) {
    const a = vertices[i];
    const b = vertices[(i + 1) % vertices.length];
    nearest = Math.min(nearest, segmentDistance(x, y, ...a, ...b));
  }
  return nearest;
}

function ellipseEdgeDistance(x, y, rx, ry) {
  // A bounded angular search gives a deterministic approximation for the
  // nearest point on an ellipse, refined twice around the best candidate.
  let bestAngle = 0;
  let best = Infinity;
  let span = Math.PI * 2;
  for (let pass = 0; pass < 3; pass += 1) {
    const steps = 128;
    const start = bestAngle - span / 2;
    for (let i = 0; i <= steps; i += 1) {
      const angle = start + span * i / steps;
      const distance = Math.hypot(x - rx * (1 + Math.cos(angle)), y - ry * (1 + Math.sin(angle)));
      if (distance < best) { best = distance; bestAngle = angle; }
    }
    span /= steps;
  }
  return best;
}
