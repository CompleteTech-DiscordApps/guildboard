import {isDeepStrictEqual} from 'node:util';
import {recordSceneChange} from './record-change.mjs';

function counts() {
  return {offered: 0, captured: 0, omitted: 0};
}

/**
 * Consume a synthetic iterable of {phase, elements, state, files} once.
 * The caller supplies a separate terminal observation in the recorder's
 * projected shape (ordered elements, viewMode and ordered file keys).
 * Phase labels describe the fixture only. They establish no editing intent.
 */
export function measureCallbackCoverage(callbacks, terminal) {
  if (!Array.isArray(terminal?.elements) || typeof terminal.viewMode !== 'boolean' ||
      !Array.isArray(terminal.files)) {
    throw new TypeError('Expected a projected terminal observation');
  }

  const events = [];
  const totals = counts();
  // Fixed counters keep even a long omitted tail independent of burst length.
  const byPhase = {
    draw: counts(), delete: counts(), undo: counts(), view: counts(), files: counts(),
  };

  for (const {phase, elements, state, files} of callbacks) {
    if (typeof phase !== 'string' || !Object.hasOwn(byPhase, phase)) {
      throw new RangeError('Unknown callback phase');
    }
    const group = byPhase[phase];
    totals.offered++;
    group.offered++;

    const before = events.length;
    recordSceneChange(events, elements, state, files);
    const outcome = events.length > before ? 'captured' : 'omitted';
    totals[outcome]++;
    group[outcome]++;
  }

  const lastRetained = events.at(-1) ?? null;
  return {
    totals,
    byPhase,
    truncated: totals.omitted > 0,
    lastRetained,
    matchesTerminal: lastRetained === null ? null : isDeepStrictEqual(lastRetained, terminal),
  };
}
