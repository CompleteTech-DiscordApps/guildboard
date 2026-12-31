export const STROKE_REDUCTION_LIMITS = Object.freeze({
  inputPoints: 100_000,
  outputPoints: 1_024,
  workUnits: 1_000_000,
  coordinate: 1_000_000,
});

function failure(code, inputCount = 0) {
  return { ok: false, code, inputCount };
}

function validPoint(point) {
  return (
    Array.isArray(point) &&
    point.length === 2 &&
    Number.isFinite(point[0]) &&
    Number.isFinite(point[1]) &&
    Math.abs(point[0]) <= STROKE_REDUCTION_LIMITS.coordinate &&
    Math.abs(point[1]) <= STROKE_REDUCTION_LIMITS.coordinate
  );
}

function pointSegmentDistance(point, start, end) {
  const dx = end[0] - start[0];
  const dy = end[1] - start[1];
  const lengthSquared = dx * dx + dy * dy;
  if (lengthSquared === 0) return Math.hypot(point[0] - start[0], point[1] - start[1]);
  const offsetX = point[0] - start[0];
  const offsetY = point[1] - start[1];
  const projection = (offsetX * dx + offsetY * dy) / lengthSquared;
  if (projection <= 0) return Math.hypot(offsetX, offsetY);
  if (projection >= 1) return Math.hypot(point[0] - end[0], point[1] - end[1]);
  return Math.abs(offsetX * dy - offsetY * dx) / Math.sqrt(lengthSquared);
}

function validOptions(options) {
  return (
    options !== null &&
    typeof options === "object" &&
    Number.isFinite(options.tolerance) &&
    options.tolerance >= 0 &&
    Number.isSafeInteger(options.maxPoints) &&
    options.maxPoints >= 2 &&
    options.maxPoints <= STROKE_REDUCTION_LIMITS.outputPoints &&
    Number.isSafeInteger(options.maxInputPoints ?? STROKE_REDUCTION_LIMITS.inputPoints) &&
    (options.maxInputPoints ?? STROKE_REDUCTION_LIMITS.inputPoints) >= 2 &&
    (options.maxInputPoints ?? STROKE_REDUCTION_LIMITS.inputPoints) <=
      STROKE_REDUCTION_LIMITS.inputPoints &&
    Number.isSafeInteger(options.maxWorkUnits ?? STROKE_REDUCTION_LIMITS.workUnits) &&
    (options.maxWorkUnits ?? STROKE_REDUCTION_LIMITS.workUnits) >= 1 &&
    (options.maxWorkUnits ?? STROKE_REDUCTION_LIMITS.workUnits) <=
      STROKE_REDUCTION_LIMITS.workUnits
  );
}

/** Independently measures every original sample against its retained segment. */
export function measureMaximumDeviation(samples, retainedIndices, maxWorkUnits) {
  if (
    !Array.isArray(samples) ||
    !Array.isArray(retainedIndices) ||
    !Number.isSafeInteger(maxWorkUnits) ||
    maxWorkUnits < 0 ||
    retainedIndices.length < 2
  ) {
    return failure("invalid_input", Array.isArray(samples) ? samples.length : 0);
  }

  let workUnits = 0;
  let maximumDeviation = 0;
  for (let segment = 0; segment < retainedIndices.length - 1; segment += 1) {
    const first = retainedIndices[segment];
    const last = retainedIndices[segment + 1];
    if (
      !Number.isSafeInteger(first) ||
      !Number.isSafeInteger(last) ||
      first < 0 ||
      last <= first ||
      last >= samples.length ||
      !validPoint(samples[first]) ||
      !validPoint(samples[last])
    ) {
      return failure("invalid_indices", samples.length);
    }
    for (let index = first; index <= last; index += 1) {
      if (++workUnits > maxWorkUnits) return failure("work_limit_exceeded", samples.length);
      if (!validPoint(samples[index])) return failure("invalid_input", samples.length);
      maximumDeviation = Math.max(
        maximumDeviation,
        pointSegmentDistance(samples[index], samples[first], samples[last]),
      );
    }
  }
  return { ok: true, maximumDeviation, workUnits };
}

/** Bounded Ramer–Douglas–Peucker experiment; it never changes the input samples. */
export function measureStrokeReduction(samples, options) {
  const inputCount = Array.isArray(samples) ? samples.length : 0;
  if (!validOptions(options)) return failure("invalid_options", inputCount);
  const maxInputPoints = options.maxInputPoints ?? STROKE_REDUCTION_LIMITS.inputPoints;
  const maxWorkUnits = options.maxWorkUnits ?? STROKE_REDUCTION_LIMITS.workUnits;
  if (!Array.isArray(samples) || inputCount < 2) return failure("invalid_input", inputCount);
  if (inputCount > maxInputPoints) return failure("input_limit_exceeded", inputCount);
  for (const point of samples) {
    if (!validPoint(point)) return failure("invalid_input", inputCount);
  }

  const retained = new Uint8Array(inputCount);
  retained[0] = 1;
  retained[inputCount - 1] = 1;
  const pending = [[0, inputCount - 1]];
  let workUnits = 0;

  while (pending.length > 0) {
    const [first, last] = pending.pop();
    let furthestIndex = -1;
    let furthestDistance = options.tolerance;
    for (let index = first + 1; index < last; index += 1) {
      if (++workUnits > maxWorkUnits) return failure("work_limit_exceeded", inputCount);
      const distance = pointSegmentDistance(samples[index], samples[first], samples[last]);
      if (distance > furthestDistance) {
        furthestDistance = distance;
        furthestIndex = index;
      }
    }
    if (furthestIndex !== -1) {
      retained[furthestIndex] = 1;
      pending.push([furthestIndex, last], [first, furthestIndex]);
    }
  }

  const retainedIndices = [];
  for (let index = 0; index < inputCount; index += 1) {
    if (retained[index]) retainedIndices.push(index);
  }
  const retainedCount = retainedIndices.length;
  if (retainedCount > options.maxPoints) {
    return { ...failure("too_many_points", inputCount), retainedCount, workUnits };
  }

  const verification = measureMaximumDeviation(samples, retainedIndices, maxWorkUnits - workUnits);
  if (!verification.ok) return { ...verification, inputCount, retainedCount, workUnits };
  if (verification.maximumDeviation > options.tolerance) {
    return { ...failure("verification_failed", inputCount), retainedCount, workUnits };
  }

  return {
    ok: true,
    inputCount,
    retainedCount,
    retainedIndices,
    points: retainedIndices.map((index) => samples[index]),
    maximumDeviation: verification.maximumDeviation,
    workUnits: workUnits + verification.workUnits,
  };
}
