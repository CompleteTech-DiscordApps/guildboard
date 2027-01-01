import { estimateCanvasBackingStoreDemand } from './scene-render-resolution.mjs';

const REQUIRED_FIELDS = [
  'cssWidth', 'cssHeight', 'pixelRatios', 'layerCount', 'bytesPerPixel',
  'maxAllocationBytes', 'maxBackingWidth', 'maxBackingHeight',
];

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Select the highest feasible caller-supplied ratio for one synthetic canvas.
 * All fields are required; either dimension cap may be null to mean no cap.
 * Missing fields return `incomplete-inputs`; malformed supplied values throw.
 * Candidates preserve caller order and duplicates, and equal ratios select
 * the first feasible occurrence. Allocation uses the rounded dimensions from
 * estimateCanvasBackingStoreDemand and its explicit layer and byte factors.
 * This is an estimate, not a measurement of browser or GPU memory.
 */
export function selectCanvasBackingStoreResolution(input) {
  if (!isRecord(input)) {
    return { status: 'incomplete-inputs', missing: ['observation'], selected: null, candidates: [] };
  }

  const missing = REQUIRED_FIELDS.filter((key) => !Object.hasOwn(input, key) || input[key] === undefined);
  if (missing.length) {
    return { status: 'incomplete-inputs', missing, selected: null, candidates: [] };
  }
  if (!Number.isFinite(input.cssWidth) || input.cssWidth < 0 ||
      !Number.isFinite(input.cssHeight) || input.cssHeight < 0) {
    throw new TypeError('CSS dimensions must be finite nonnegative numbers');
  }
  if (!Array.isArray(input.pixelRatios)) throw new TypeError('pixelRatios must be an array');
  for (const ratio of input.pixelRatios) {
    if (!Number.isFinite(ratio) || ratio <= 0) {
      throw new TypeError('pixelRatios must contain finite positive numbers');
    }
  }
  if (!Number.isSafeInteger(input.layerCount) || input.layerCount < 1) {
    throw new TypeError('layerCount must be a positive safe integer');
  }
  if (!Number.isSafeInteger(input.bytesPerPixel) || input.bytesPerPixel < 1) {
    throw new TypeError('bytesPerPixel must be a positive safe integer');
  }
  if (!Number.isSafeInteger(input.maxAllocationBytes) || input.maxAllocationBytes < 0) {
    throw new TypeError('maxAllocationBytes must be a nonnegative safe integer');
  }
  for (const key of ['maxBackingWidth', 'maxBackingHeight']) {
    const cap = input[key];
    if (cap !== null && (!Number.isSafeInteger(cap) || cap < 0)) {
      throw new TypeError(`${key} must be null or a nonnegative safe integer`);
    }
  }

  const candidates = input.pixelRatios.map((ratio, index) => {
    const demand = estimateCanvasBackingStoreDemand({
      cssWidth: input.cssWidth,
      cssHeight: input.cssHeight,
      pixelRatio: ratio,
      layerCount: input.layerCount,
      bytesPerPixel: input.bytesPerPixel,
    });
    const exclusionReasons = [];
    if (demand.allocationBytes > input.maxAllocationBytes) exclusionReasons.push('byte-budget');
    if (input.maxBackingWidth !== null && demand.backingWidth > input.maxBackingWidth) {
      exclusionReasons.push('width-cap');
    }
    if (input.maxBackingHeight !== null && demand.backingHeight > input.maxBackingHeight) {
      exclusionReasons.push('height-cap');
    }
    return {
      index,
      pixelRatio: ratio,
      backingWidth: demand.backingWidth,
      backingHeight: demand.backingHeight,
      allocationBytes: demand.allocationBytes,
      feasible: exclusionReasons.length === 0,
      exclusionReasons,
    };
  });

  let selectedIndex = -1;
  for (let index = 0; index < candidates.length; index += 1) {
    if (candidates[index].feasible && (selectedIndex === -1 ||
        candidates[index].pixelRatio > candidates[selectedIndex].pixelRatio)) selectedIndex = index;
  }
  if (selectedIndex === -1) {
    return { status: 'no-feasible-choice', missing: [], selected: null, candidates };
  }
  return { status: 'selected', missing: [], selected: candidates[selectedIndex], candidates };
}
