/**
 * Clip an ordered list of projected line segments to a padded viewport.
 *
 * `segments` is an array of `{ from: { x, y }, to: { x, y } }` records.
 * Adjacent clipped segments are grouped only when their source segments are
 * consecutive, meet at the same point, and the visible intervals reach that
 * shared point. The output records each segment's source index and inclusive
 * entry/exit fractions. This is a geometry experiment; it does not simplify,
 * draw, or mutate a canonical scene.
 *
 * `maxOutputSegments` bounds returned segment records. If validation or that
 * limit prevents a complete result, no partial runs are returned.
 */
export function clipPolylineToViewport(segments, viewport, paintPadding, maxOutputSegments) {
  const fallback = (reason) => ({ supported: false, reason });

  if (!Array.isArray(segments)) return fallback('invalid-segments');
  if (!viewport || typeof viewport !== 'object' || Array.isArray(viewport) ||
      ![viewport.minX, viewport.minY, viewport.maxX, viewport.maxY].every(Number.isFinite) ||
      viewport.minX > viewport.maxX || viewport.minY > viewport.maxY) {
    return fallback('invalid-viewport');
  }
  if (!Number.isFinite(paintPadding) || paintPadding < 0) {
    return fallback('invalid-paint-padding');
  }
  if (!Number.isSafeInteger(maxOutputSegments) || maxOutputSegments < 0) {
    return fallback('invalid-output-limit');
  }

  const bounds = {
    minX: viewport.minX - paintPadding,
    minY: viewport.minY - paintPadding,
    maxX: viewport.maxX + paintPadding,
    maxY: viewport.maxY + paintPadding,
  };
  if (!Object.values(bounds).every(Number.isFinite)) return fallback('nonfinite-padded-viewport');

  const runs = [];
  let outputCount = 0;
  let previous = null;

  for (let sourceSegmentIndex = 0; sourceSegmentIndex < segments.length; sourceSegmentIndex += 1) {
    const segment = segments[sourceSegmentIndex];
    if (!segment || typeof segment !== 'object' || Array.isArray(segment) ||
        !segment.from || !segment.to ||
        !Number.isFinite(segment.from.x) || !Number.isFinite(segment.from.y) ||
        !Number.isFinite(segment.to.x) || !Number.isFinite(segment.to.y)) {
      return fallback('invalid-segment');
    }

    const dx = segment.to.x - segment.from.x;
    const dy = segment.to.y - segment.from.y;
    if (!Number.isFinite(dx) || !Number.isFinite(dy)) return fallback('nonfinite-segment');

    // Liang–Barsky clipping. Inclusive comparisons retain edge overlap and
    // corner tangencies, including a zero-length visible interval.
    let entryFraction = 0;
    let exitFraction = 1;
    const constraints = [
      [-dx, segment.from.x - bounds.minX],
      [dx, bounds.maxX - segment.from.x],
      [-dy, segment.from.y - bounds.minY],
      [dy, bounds.maxY - segment.from.y],
    ];
    let visible = true;
    for (const [p, q] of constraints) {
      if (p === 0) {
        if (q < 0) {
          visible = false;
          break;
        }
        continue;
      }
      const fraction = q / p;
      if (!Number.isFinite(fraction)) return fallback('nonfinite-intersection');
      if (p < 0) entryFraction = Math.max(entryFraction, fraction);
      else exitFraction = Math.min(exitFraction, fraction);
      if (entryFraction > exitFraction) {
        visible = false;
        break;
      }
    }

    if (!visible) {
      previous = null;
      continue;
    }
    if (outputCount === maxOutputSegments) return fallback('output-limit');

    const record = { sourceSegmentIndex, entryFraction, exitFraction };
    const joinsPrevious = previous !== null &&
      previous.sourceSegmentIndex + 1 === sourceSegmentIndex &&
      previous.exitFraction === 1 && entryFraction === 0 &&
      previous.to.x === segment.from.x && previous.to.y === segment.from.y;
    if (joinsPrevious) {
      runs[runs.length - 1].segments.push(record);
    } else {
      runs.push({ segments: [record] });
    }
    outputCount += 1;
    previous = { sourceSegmentIndex, exitFraction, to: segment.to };
  }

  return { supported: true, runs };
}
