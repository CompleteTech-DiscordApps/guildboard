/**
 * Build a detached corner-rounding preview for an unbound line or arrow.
 * Input and output coordinates use the path's relative point space (the
 * coordinates stored in element.points), so the preview does not rebase or
 * mutate the element. The output is a start point and an ordered command list:
 * line commands contain `to`; quadratic commands contain `control` and `to`.
 */
export function previewPathCornerRounding(element, trimDistance, options = {}) {
  const refuse = (reason) => ({ supported: false, reason });
  if (!options || typeof options !== 'object' || Array.isArray(options)) {
    return refuse('invalid-options');
  }
  if (!element || typeof element !== 'object' || Array.isArray(element)) {
    return refuse('invalid-geometry');
  }
  if (element.type !== 'line' && element.type !== 'arrow') {
    return refuse('path-type-unsupported');
  }
  if (element.startBinding != null || element.endBinding != null) {
    return refuse('bindings-unsupported');
  }
  if (!Array.isArray(element.points) || element.points.some((point) =>
    !point || typeof point !== 'object' || Array.isArray(point) ||
    !Number.isFinite(point.x) || !Number.isFinite(point.y))) {
    return refuse('invalid-geometry');
  }
  if (element.points.length < 2) return refuse('too-few-points');
  if (!Number.isFinite(trimDistance) || trimDistance < 0) return refuse('invalid-trim-distance');

  const maxPoints = options.maxPoints ?? 100;
  if (!Number.isInteger(maxPoints) || maxPoints < 2) return refuse('invalid-point-limit');
  if (element.points.length > maxPoints) return refuse('point-limit-exceeded');

  // Consecutive duplicates have no direction and cannot define a corner.
  // Removing them also keeps the output independent of redundant input points.
  const points = [];
  for (const point of element.points) {
    const previous = points.at(-1);
    if (!previous || point.x !== previous.x || point.y !== previous.y) {
      points.push({ x: point.x, y: point.y });
    }
  }
  if (points.length < 2) return refuse('degenerate-path');

  const edges = [];
  for (let i = 0; i < points.length - 1; i += 1) {
    const dx = points[i + 1].x - points[i].x;
    const dy = points[i + 1].y - points[i].y;
    const length = Math.hypot(dx, dy);
    if (!Number.isFinite(dx) || !Number.isFinite(dy) || !Number.isFinite(length) || length === 0) {
      return refuse('invalid-geometry');
    }
    edges.push({ length, x: dx / length, y: dy / length });
  }

  const corners = points.map(() => null);
  if (trimDistance > 0) {
    for (let i = 1; i < points.length - 1; i += 1) {
      const incoming = edges[i - 1];
      const outgoing = edges[i];
      const cross = incoming.x * outgoing.y - incoming.y * outgoing.x;
      const dot = incoming.x * outgoing.x + incoming.y * outgoing.y;
      // Keep straight-through vertices and exact/near reversals as line joins.
      // A reversal has no unique smooth tangent direction to round toward.
      if (Math.abs(cross) <= 1e-12 || dot <= -1 + 1e-12) continue;

      const trim = Math.min(trimDistance, incoming.length / 2, outgoing.length / 2);
      if (trim <= 0) continue;
      const vertex = points[i];
      const entry = { x: vertex.x - incoming.x * trim, y: vertex.y - incoming.y * trim };
      const exit = { x: vertex.x + outgoing.x * trim, y: vertex.y + outgoing.y * trim };
      if (![entry.x, entry.y, exit.x, exit.y].every(Number.isFinite)) return refuse('invalid-geometry');
      corners[i] = { entry, control: vertex, exit };
    }
  }

  const segments = [];
  let cursor = points[0];
  let outputPointCount = 1;
  const appendLine = (to) => {
    segments.push({ type: 'line', from: cursor, to });
    cursor = to;
    outputPointCount += 1;
  };
  const appendQuadratic = (corner) => {
    segments.push({ type: 'quadratic', from: cursor, control: corner.control, to: corner.exit });
    cursor = corner.exit;
    outputPointCount += 2;
  };

  for (let i = 1; i < points.length - 1; i += 1) {
    const corner = corners[i];
    if (!corner) {
      appendLine(points[i]);
      continue;
    }
    appendLine(corner.entry);
    appendQuadratic(corner);
  }
  appendLine(points.at(-1));

  if (segments.some((segment) => Object.values(segment).some((value) =>
    value && typeof value === 'object' && ![value.x, value.y].every(Number.isFinite)))) {
    return refuse('invalid-geometry');
  }
  if (outputPointCount > maxPoints) return refuse('point-limit-exceeded');
  return { supported: true, start: points[0], segments, pointCount: outputPointCount };
}
