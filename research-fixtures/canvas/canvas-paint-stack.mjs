const IDENTITY = Object.freeze([1, 0, 0, 1, 0, 0]);
const DEFAULT_DIAGNOSTIC_LIMIT = 32;

function finiteMatrix(matrix) {
  return Array.isArray(matrix) && matrix.length === 6 && matrix.every(Number.isFinite);
}

function multiply(left, right) {
  const [a, b, c, d, e, f] = left;
  const [g, h, i, j, k, l] = right;
  return [a * g + c * h, b * g + d * h, a * i + c * j, b * i + d * j,
    a * k + c * l + e, b * k + d * l + f];
}

function sameMatrix(left, right) {
  return finiteMatrix(left) && finiteMatrix(right) && left.every((value, index) => value === right[index]);
}

function snapshot(state) {
  return {
    depth: state.depth,
    localTransform: [...state.localTransform],
    viewportTransform: [...state.viewportTransform],
    clips: [...state.clips],
  };
}

function sameState(actual, expected) {
  return actual && Number.isSafeInteger(expected?.depth) && expected.depth >= 0 &&
    sameMatrix(actual.localTransform, expected.localTransform) &&
    sameMatrix(actual.viewportTransform, expected.viewportTransform) &&
    Array.isArray(expected.clips) && actual.depth === expected.depth &&
    actual.clips.length === expected.clips.length && actual.clips.every((owner, index) => owner === expected.clips[index]);
}

/**
 * Observe synthetic canvas paint records. Records have `{ type, matrix? }`
 * and use `objectStart`, `objectEnd`, `save`, `restore`, `transform`, `clip`,
 * `draw`, and `drawFailed` types. A frame provides a six-number viewport and
 * expected `{ entries: [...states], final: state }` baseline. State contains
 * depth, localTransform, viewportTransform, and clip owner object positions.
 * The observer retains only bounded diagnostics and never returns input data.
 */
export function observeCanvasPaintStack(frames, { maxDiagnostics = DEFAULT_DIAGNOSTIC_LIMIT } = {}) {
  if (!Array.isArray(frames)) throw new TypeError('frames must be an array');
  if (!Number.isSafeInteger(maxDiagnostics) || maxDiagnostics < 0) {
    throw new TypeError('maxDiagnostics must be a nonnegative safe integer');
  }

  const diagnostics = [];
  let diagnosticCount = 0;
  const report = (frameIndex, eventIndex, kind) => {
    diagnosticCount += 1;
    if (diagnostics.length < maxDiagnostics) diagnostics.push({ frameIndex, eventIndex, kind });
  };
  const framesObserved = [];

  frames.forEach((frame, frameIndex) => {
    if (!frame || !Array.isArray(frame.events) || !finiteMatrix(frame.viewportTransform)) {
      throw new TypeError(`frame ${frameIndex} has invalid events or viewportTransform`);
    }
    const state = { depth: 0, localTransform: [...IDENTITY], viewportTransform: [...frame.viewportTransform], clips: [] };
    const stack = [];
    let activeObject = -1;
    let objectPosition = 0;
    let entryCount = 0;

    const compare = (expected, eventIndex, kind) => {
      if (!sameState(snapshot(state), expected)) report(frameIndex, eventIndex, kind);
    };

    frame.events.forEach((event, eventIndex) => {
      if (!event || typeof event.type !== 'string') {
        report(frameIndex, eventIndex, 'invalid-event');
        return;
      }
      switch (event.type) {
        case 'objectStart': {
          if (activeObject !== -1) report(frameIndex, eventIndex, 'nested-object');
          activeObject = objectPosition++;
          compare(frame.expected?.entries?.[entryCount], eventIndex, 'object-entry-mismatch');
          entryCount += 1;
          break;
        }
        case 'objectEnd': {
          if (activeObject === -1) {
            report(frameIndex, eventIndex, 'object-end-without-start');
            break;
          }
          const entry = frame.expected?.entries?.[activeObject];
          if (entry && (state.depth !== entry.depth || !sameMatrix(state.localTransform, entry.localTransform) ||
              state.clips.length !== (entry.clips?.length ?? -1) ||
              !state.clips.every((owner, index) => owner === entry.clips[index]))) {
            report(frameIndex, eventIndex, 'object-state-leak');
          }
          activeObject = -1;
          break;
        }
        case 'save':
          stack.push({ localTransform: [...state.localTransform], clips: [...state.clips] });
          state.depth += 1;
          break;
        case 'restore': {
          const saved = stack.pop();
          if (!saved) {
            report(frameIndex, eventIndex, 'restore-underflow');
            break;
          }
          state.depth -= 1;
          state.localTransform = saved.localTransform;
          state.clips = saved.clips;
          break;
        }
        case 'transform':
          if (!finiteMatrix(event.matrix)) {
            report(frameIndex, eventIndex, 'nonfinite-matrix');
            break;
          }
          const nextTransform = multiply(state.localTransform, event.matrix);
          if (!nextTransform.every(Number.isFinite)) report(frameIndex, eventIndex, 'nonfinite-result');
          else state.localTransform = nextTransform;
          break;
        case 'clip':
          if (activeObject === -1) report(frameIndex, eventIndex, 'clip-outside-object');
          state.clips.push(activeObject);
          break;
        case 'draw':
        case 'drawFailed':
          break;
        default:
          report(frameIndex, eventIndex, 'unknown-event');
      }
    });

    if (activeObject !== -1) report(frameIndex, frame.events.length, 'object-not-ended');
    compare(frame.expected?.final, frame.events.length, 'final-state-mismatch');
    framesObserved.push({ frameIndex, eventCount: frame.events.length, objectCount: objectPosition });
  });

  return {
    ok: diagnosticCount === 0,
    diagnosticCount,
    diagnostics,
    diagnosticsTruncated: diagnosticCount > diagnostics.length,
    frames: framesObserved,
  };
}
