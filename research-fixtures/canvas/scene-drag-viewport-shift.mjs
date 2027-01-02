// Synthetic partial research evidence for GB-T3.R1 (#98); this does not implement or unblock #99.
import { beginSceneDragTranslation } from './scene-drag-translation.mjs';

function finite(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function readObservation(value, name) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new TypeError(`${name} must be an observation`);
  }
  if (!Number.isSafeInteger(value.sequence) || value.sequence < 0) {
    throw new RangeError(`${name}.sequence must be a nonnegative safe integer`);
  }
  const { sample, editorOffset, viewport } = value;
  for (const [pointName, point] of [['sample', sample], ['editorOffset', editorOffset]]) {
    if (point === null || typeof point !== 'object' || Array.isArray(point) ||
        !finite(point.x) || !finite(point.y)) {
      throw new RangeError(`${name}.${pointName} must contain finite x and y coordinates`);
    }
  }
  if (viewport === null || typeof viewport !== 'object' || Array.isArray(viewport) ||
      !finite(viewport.scrollX) || !finite(viewport.scrollY) || !finite(viewport.zoom) ||
      viewport.zoom <= 0) {
    throw new RangeError(`${name}.viewport must contain finite scroll values and a positive zoom`);
  }
  return {
    sequence: value.sequence,
    sample: { x: sample.x, y: sample.y },
    editorOffset: { x: editorOffset.x, y: editorOffset.y },
    viewport: { scrollX: viewport.scrollX, scrollY: viewport.scrollY, zoom: viewport.zoom },
  };
}

function scenePointAt(observation) {
  const { sample, editorOffset, viewport } = observation;
  const point = {
    x: (sample.x - editorOffset.x) / viewport.zoom - viewport.scrollX,
    y: (sample.y - editorOffset.y) / viewport.zoom - viewport.scrollY,
  };
  if (!finite(point.x) || !finite(point.y)) {
    throw new RangeError('observation maps to an unrepresentable scene point');
  }
  return point;
}

function screenPointAt(scenePoint, observation) {
  const { editorOffset, viewport } = observation;
  const point = {
    x: editorOffset.x + (scenePoint.x + viewport.scrollX) * viewport.zoom,
    y: editorOffset.y + (scenePoint.y + viewport.scrollY) * viewport.zoom,
  };
  if (!finite(point.x) || !finite(point.y)) {
    throw new RangeError('scene point maps to an unrepresentable client point');
  }
  return point;
}

/**
 * Exercise a drag across viewport changes using atomic sample/viewport observations.
 * This fixture does not schedule edge pan, capture pointers, or submit operations.
 */
export function beginSceneDragViewportShift(scene, selectedIds, initialInput) {
  const initial = readObservation(initialInput, 'initial observation');
  const grabPoint = scenePointAt(initial);
  const translation = beginSceneDragTranslation(scene, selectedIds, grabPoint);
  let latestSequence = initial.sequence;

  const sample = (input, kind, currentScene) => {
    const observation = readObservation(input, 'observation');
    if (observation.sequence <= latestSequence) {
      return { complete: false, reason: 'stale-observation', scene: null, diagnostic: null };
    }
    const pointer = scenePointAt(observation);
    const expectedScreenPosition = screenPointAt(grabPoint, observation);
    const drift = {
      x: observation.sample.x - expectedScreenPosition.x,
      y: observation.sample.y - expectedScreenPosition.y,
    };
    const driftDistance = Math.hypot(drift.x, drift.y);
    if (!finite(driftDistance)) throw new RangeError('drift distance is unrepresentable');

    latestSequence = observation.sequence;
    const result = kind === 'finish'
      ? translation.finish(pointer, currentScene)
      : translation.preview(pointer, currentScene);
    return {
      ...result,
      diagnostic: {
        sequence: observation.sequence,
        originalGrabPoint: { ...grabPoint },
        expectedScreenPosition,
        sample: { ...observation.sample },
        drift,
        driftDistance,
      },
    };
  };

  return Object.freeze({
    preview(observation, currentScene = scene) {
      return sample(observation, 'preview', currentScene);
    },
    finish(observation, currentScene = scene) {
      return sample(observation, 'finish', currentScene);
    },
    cancel: () => translation.cancel(),
  });
}
