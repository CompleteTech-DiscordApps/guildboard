const MAX_SOURCE_SEGMENTS = 100_000;
const MAX_PATTERN_ENTRIES = 1_024;

const fallback = (reason) => ({ supported: false, reason });
const modulo = (value, divisor) => ((value % divisor) + divisor) % divisor;

/**
 * Attach dash phases to records from clipPolylineToViewport without changing
 * the source geometry or expanding the path into individual dash fragments.
 * Phase uses distance along the complete projected source polyline.
 */
export function phaseVisibleRuns(segments, clipping, pattern, initialOffset = 0) {
  if (!Array.isArray(segments) || segments.length > MAX_SOURCE_SEGMENTS) {
    return fallback('invalid-segments');
  }
  if (!clipping || typeof clipping !== 'object' || clipping.supported !== true ||
      !Array.isArray(clipping.runs) || clipping.runs.length > MAX_SOURCE_SEGMENTS) {
    return fallback('invalid-clipping');
  }
  if (!Array.isArray(pattern) || pattern.length === 0 || pattern.length > MAX_PATTERN_ENTRIES ||
      !pattern.every((length) => Number.isFinite(length) && length > 0) ||
      !Number.isFinite(initialOffset)) return fallback('invalid-pattern');

  const lengths = [];
  for (const segment of segments) {
    if (!segment || typeof segment !== 'object' || !segment.from || !segment.to ||
        !Number.isFinite(segment.from.x) || !Number.isFinite(segment.from.y) ||
        !Number.isFinite(segment.to.x) || !Number.isFinite(segment.to.y)) {
      return fallback('invalid-segment');
    }
    const length = Math.hypot(segment.to.x - segment.from.x, segment.to.y - segment.from.y);
    if (!Number.isFinite(length)) return fallback('invalid-segment');
    lengths.push(length);
  }

  // Repeating an odd number of alternating dash/gap entries would invert
  // their meaning on every cycle. Double it to preserve parity.
  const effectivePattern = pattern.length % 2 === 0 ? [...pattern] : [...pattern, ...pattern];
  const cycleLength = effectivePattern.reduce((sum, length) => sum + length, 0);
  if (!Number.isFinite(cycleLength) || cycleLength <= 0) return fallback('invalid-pattern');

  const prefix = new Array(lengths.length + 1);
  prefix[0] = 0;
  for (let index = 0; index < lengths.length; index += 1) {
    prefix[index + 1] = prefix[index] + lengths[index];
    if (!Number.isFinite(prefix[index + 1])) return fallback('distance-overflow');
  }

  const baseOffset = modulo(initialOffset, cycleLength);
  const runs = [];
  let recordCount = 0;
  for (const run of clipping.runs) {
    if (!run || typeof run !== 'object' || !Array.isArray(run.segments)) {
      return fallback('invalid-clipping');
    }
    const phased = [];
    for (const record of run.segments) {
      if (!record || !Number.isSafeInteger(record.sourceSegmentIndex) ||
          record.sourceSegmentIndex < 0 || record.sourceSegmentIndex >= segments.length ||
          !Number.isFinite(record.entryFraction) || !Number.isFinite(record.exitFraction) ||
          record.entryFraction < 0 || record.entryFraction > record.exitFraction ||
          record.exitFraction > 1) return fallback('invalid-clipping');
      recordCount += 1;
      if (recordCount > MAX_SOURCE_SEGMENTS) return fallback('output-limit');

      const index = record.sourceSegmentIndex;
      const distance = prefix[index] + lengths[index] * record.entryFraction;
      if (!Number.isFinite(distance)) return fallback('distance-overflow');
      phased.push({
        sourceSegmentIndex: index,
        entryFraction: record.entryFraction,
        exitFraction: record.exitFraction,
        dashOffset: modulo(baseOffset + modulo(distance, cycleLength), cycleLength),
      });
    }
    runs.push({ segments: phased });
  }

  return { supported: true, pattern: effectivePattern, cycleLength, runs };
}
