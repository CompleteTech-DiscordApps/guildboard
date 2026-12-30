import {isDeepStrictEqual} from 'node:util';

/**
 * Summarize ordered full-scene callbacks from recordSceneChange for one
 * synthetic eraser gesture. This records observations only; it does not
 * infer hit tests or create editor/server operations.
 */
export function observeEraserTrace(startingScene, intendedTargetIds, samples) {
  if (!Array.isArray(startingScene) || !Array.isArray(intendedTargetIds) || !Array.isArray(samples)) {
    throw new TypeError('starting scene, intended targets, and samples must be arrays');
  }

  const indexScene = (elements, label) => {
    if (!Array.isArray(elements)) throw new TypeError(`${label} elements must be an array`);
    const indexed = new Map();
    for (const element of elements) {
      if (!element || typeof element.id !== 'string' || element.id.length === 0) {
        throw new TypeError(`${label} elements must have non-empty string ids`);
      }
      if (indexed.has(element.id)) throw new TypeError(`${label} element ids must be unique`);
      indexed.set(element.id, element);
    }
    return indexed;
  };

  const initial = indexScene(startingScene, 'starting scene');
  if (new Set(intendedTargetIds).size !== intendedTargetIds.length ||
      intendedTargetIds.some(id => typeof id !== 'string' || id.length === 0)) {
    throw new TypeError('intended target ids must be unique non-empty strings');
  }
  for (const id of intendedTargetIds) {
    const element = initial.get(id);
    if (!element || element.isDeleted === true) {
      throw new TypeError(`intended target ${id} must be live in the starting scene`);
    }
  }

  const intended = new Set(intendedTargetIds);
  const firstTombstone = new Map(intendedTargetIds.map(id => [id, null]));
  const preexistingTombstones = [...initial.values()]
    .filter(element => element.isDeleted === true).map(element => element.id);
  const unrelatedDeletions = [];
  const disappearances = [];
  const revivals = [];
  let previous = initial;
  let previousSnapshot = null;
  let duplicateCallbacks = 0;

  for (let sampleIndex = 0; sampleIndex < samples.length; sampleIndex++) {
    const sample = samples[sampleIndex];
    if (!sample || typeof sample !== 'object') throw new TypeError(`sample ${sampleIndex} must be an object`);
    const current = indexScene(sample.elements, `sample ${sampleIndex}`);
    if (previousSnapshot && isDeepStrictEqual(previousSnapshot, sample.elements)) {
      duplicateCallbacks++;
      continue;
    }

    for (const [id, before] of previous) {
      const after = current.get(id);
      if (!after) {
        disappearances.push({id, sampleIndex});
        continue;
      }
      const wasDeleted = before.isDeleted === true;
      const isDeleted = after.isDeleted === true;
      if (!wasDeleted && isDeleted) {
        if (intended.has(id) && firstTombstone.get(id) === null) firstTombstone.set(id, sampleIndex);
        if (!intended.has(id)) unrelatedDeletions.push({id, sampleIndex});
      } else if (wasDeleted && !isDeleted) {
        revivals.push({id, sampleIndex});
      }
    }

    previous = current;
    previousSnapshot = sample.elements;
  }

  const targets = intendedTargetIds.map(id => ({id, firstTombstoneSample: firstTombstone.get(id)}));
  return {
    targets,
    preexistingTombstones,
    unrelatedDeletions,
    disappearances,
    revivals,
    duplicateCallbacks,
    missingFinalObservation: targets.filter(target => target.firstTombstoneSample === null).map(({id}) => id),
  };
}
