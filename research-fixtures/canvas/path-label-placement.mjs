/**
 * Preview the placement of an externally measured label on an unbound path.
 * The path is read in scene coordinates using the same element origin and
 * center-pivot rotation convention as path-anchors.mjs. The returned anchor
 * is the label center; `offset` is signed along the tangent's left normal.
 *
 * A vertex selects the outgoing non-zero segment at an exact bend. At the
 * final endpoint, the last incoming non-zero segment is used. Zero-length
 * segments are skipped. Tangent and text orientation follow stored vertex
 * order, so reversing a path reverses both its tangent and its label angle.
 */
export function previewPathLabelPlacement(element, placement, options = {}) {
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
  if (![element.x, element.y, element.width, element.height, element.angle].every(Number.isFinite) ||
      element.width < 0 || element.height < 0) {
    return refuse('invalid-geometry');
  }
  if (!placement || typeof placement !== 'object' || Array.isArray(placement)) {
    return refuse('invalid-placement');
  }
  const { fraction, offset, labelWidth, labelHeight } = placement;
  if (![fraction, offset, labelWidth, labelHeight].every(Number.isFinite)) {
    return refuse('invalid-placement');
  }
  if (fraction < 0 || fraction > 1) return refuse('fraction-out-of-range');
  if (labelWidth < 0 || labelHeight < 0) return refuse('invalid-label-size');
  const maxPoints = options.maxPoints ?? 100;
  if (!Number.isInteger(maxPoints) || maxPoints < 2) return refuse('invalid-point-limit');
  if (element.points.length > maxPoints) return refuse('point-limit-exceeded');

  const pivotX = element.x + element.width / 2;
  const pivotY = element.y + element.height / 2;
  const cosine = Math.cos(element.angle);
  const sine = Math.sin(element.angle);
  if (![pivotX, pivotY, cosine, sine].every(Number.isFinite)) {
    return refuse('invalid-geometry');
  }
  const scenePoints = element.points.map(({ x, y }) => {
    const dx = element.x + x - pivotX;
    const dy = element.y + y - pivotY;
    return {
      x: pivotX + cosine * dx - sine * dy,
      y: pivotY + sine * dx + cosine * dy,
    };
  });
  if (scenePoints.some(({ x, y }) => !Number.isFinite(x) || !Number.isFinite(y))) {
    return refuse('invalid-geometry');
  }

  const segments = [];
  let totalLength = 0;
  for (let index = 0; index < scenePoints.length - 1; index += 1) {
    const start = scenePoints[index];
    const end = scenePoints[index + 1];
    const dx = end.x - start.x;
    const dy = end.y - start.y;
    // Rotation can perturb scene-space lengths by a few ulps and move an
    // exact bend fraction to the incoming segment. Measure on stored points.
    const sourceDx = element.points[index + 1].x - element.points[index].x;
    const sourceDy = element.points[index + 1].y - element.points[index].y;
    const length = Math.hypot(sourceDx, sourceDy);
    if (!Number.isFinite(length)) return refuse('invalid-geometry');
    if (length === 0) continue;
    const sceneLength = Math.hypot(dx, dy);
    if (!Number.isFinite(sceneLength)) return refuse('invalid-geometry');
    if (sceneLength === 0) continue;
    segments.push({ start, dx, dy, length, sceneLength, startDistance: totalLength });
    totalLength += length;
    if (!Number.isFinite(totalLength)) return refuse('invalid-geometry');
  }
  if (totalLength === 0) return refuse('degenerate-path');

  const target = fraction * totalLength;
  // Strict `<` makes exact interior bends select the outgoing segment. The
  // final endpoint has no outgoing segment, so it uses the last segment.
  let segment = segments[segments.length - 1];
  if (fraction < 1) {
    segment = segments.find((candidate) =>
      target < candidate.startDistance + candidate.length);
  }
  if (!segment) return refuse('degenerate-path');
  const along = Math.max(0, Math.min(segment.sceneLength, target - segment.startDistance));
  const tangent = { x: segment.dx / segment.sceneLength, y: segment.dy / segment.sceneLength };
  const normal = { x: -tangent.y, y: tangent.x };
  const anchor = {
    x: segment.start.x + tangent.x * along + normal.x * offset,
    y: segment.start.y + tangent.y * along + normal.y * offset,
  };
  const halfWidth = labelWidth / 2;
  const halfHeight = labelHeight / 2;
  const corners = [
    { x: anchor.x - tangent.x * halfWidth - normal.x * halfHeight,
      y: anchor.y - tangent.y * halfWidth - normal.y * halfHeight },
    { x: anchor.x + tangent.x * halfWidth - normal.x * halfHeight,
      y: anchor.y + tangent.y * halfWidth - normal.y * halfHeight },
    { x: anchor.x + tangent.x * halfWidth + normal.x * halfHeight,
      y: anchor.y + tangent.y * halfWidth + normal.y * halfHeight },
    { x: anchor.x - tangent.x * halfWidth + normal.x * halfHeight,
      y: anchor.y - tangent.y * halfWidth + normal.y * halfHeight },
  ];
  if (![anchor.x, anchor.y, ...corners.flatMap(({ x, y }) => [x, y])].every(Number.isFinite)) {
    return refuse('placement-overflow');
  }
  return {
    supported: true,
    anchor,
    tangent: { ...tangent, angle: Math.atan2(tangent.y, tangent.x) },
    corners,
    totalLength,
  };
}
