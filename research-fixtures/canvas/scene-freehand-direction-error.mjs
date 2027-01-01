const MAX_SAMPLES = 4096;
const MAX_COORDINATE = 1e150;

function pointSequence(samples, name) {
  if (!Array.isArray(samples)) throw new TypeError(`${name} must be an array`);
  if (samples.length < 1 || samples.length > MAX_SAMPLES) {
    throw new RangeError(`${name} must contain between 1 and ${MAX_SAMPLES} samples`);
  }
  return samples.map((point, sourceIndex) => {
    if (!point || typeof point !== 'object' || Array.isArray(point) ||
        !Number.isFinite(point.x) || !Number.isFinite(point.y) ||
        Math.abs(point.x) > MAX_COORDINATE || Math.abs(point.y) > MAX_COORDINATE) {
      throw new TypeError(`${name}[${sourceIndex}] must have finite bounded x and y coordinates`);
    }
    return {x: point.x, y: point.y, sourceIndex};
  });
}

function collapseCoincident(samples) {
  const points = [];
  const sourceToPoint = new Array(samples.length);
  for (const point of samples) {
    const previous = points.at(-1);
    if (previous && previous.x === point.x && previous.y === point.y) {
      sourceToPoint[point.sourceIndex] = points.length - 1;
    } else {
      sourceToPoint[point.sourceIndex] = points.length;
      points.push(point);
    }
  }
  return {points, sourceToPoint};
}

function normalizeAngle(angle) {
  if (angle > Math.PI) angle -= 2 * Math.PI;
  if (angle <= -Math.PI) angle += 2 * Math.PI;
  return angle;
}

function signedTurn(before, vertex, after) {
  const incoming = Math.atan2(vertex.y - before.y, vertex.x - before.x);
  const outgoing = Math.atan2(after.y - vertex.y, after.x - vertex.x);
  return normalizeAngle(outgoing - incoming);
}

function turnRecords(points) {
  const turns = [];
  for (let index = 1; index + 1 < points.length; index++) {
    turns.push({
      pointIndex: index,
      sourceIndex: points[index].sourceIndex,
      signedAngle: signedTurn(points[index - 1], points[index], points[index + 1]),
    });
  }
  return turns;
}

/**
 * Compare original local turns with turns in a retained-index subsequence.
 * Consecutive equal coordinates form one point, represented by the first
 * source index in the run. Angles are signed radians in (-PI, PI]; straight
 * sections have angle zero. A stroke with fewer than three distinct points
 * has no defined turn. The O(n) work and storage are capped at 4096 samples.
 */
export function measureFreehandDirectionError(original, retainedIndices) {
  const samples = pointSequence(original, 'original');
  if (!Array.isArray(retainedIndices)) throw new TypeError('retainedIndices must be an array');
  if (retainedIndices.length > MAX_SAMPLES) {
    throw new RangeError(`retainedIndices must contain at most ${MAX_SAMPLES} indices`);
  }
  let previous = -1;
  for (const index of retainedIndices) {
    if (!Number.isSafeInteger(index) || index < 0 || index >= samples.length || index <= previous) {
      throw new RangeError('retainedIndices must be strictly increasing valid source indices');
    }
    previous = index;
  }

  const originalPath = collapseCoincident(samples);
  const retainedSamples = retainedIndices.map(index => samples[index]);
  const retainedPath = collapseCoincident(retainedSamples);
  const originalTurns = turnRecords(originalPath.points);
  const reducedTurns = turnRecords(retainedPath.points);
  const originalByPoint = new Map(originalTurns.map(turn => [turn.pointIndex, turn]));
  const retainedCorners = [];
  for (const turn of reducedTurns) {
    const sourceIndex = turn.sourceIndex;
    const originalPointIndex = originalPath.sourceToPoint[sourceIndex];
    const sourceTurn = originalByPoint.get(originalPointIndex);
    retainedCorners.push({
      sourceIndex,
      originalAngle: sourceTurn?.signedAngle ?? null,
      reducedAngle: turn.signedAngle,
      signedError: sourceTurn ? normalizeAngle(turn.signedAngle - sourceTurn.signedAngle) : null,
    });
  }

  const retainedPointIndices = new Set(retainedIndices.map(index => originalPath.sourceToPoint[index]));
  let largestOmittedTurn = null;
  for (const turn of originalTurns) {
    if (retainedPointIndices.has(turn.pointIndex)) continue;
    const magnitude = Math.abs(turn.signedAngle);
    if (!largestOmittedTurn || magnitude > largestOmittedTurn.magnitude) {
      largestOmittedTurn = {
        sourceIndex: turn.sourceIndex,
        signedAngle: turn.signedAngle,
        magnitude,
      };
    }
  }

  return {
    status: originalTurns.length ? 'defined' : 'undefined-direction',
    distinctOriginalPoints: originalPath.points.length,
    distinctRetainedPoints: retainedPath.points.length,
    retainedCorners,
    largestOmittedTurn,
  };
}
