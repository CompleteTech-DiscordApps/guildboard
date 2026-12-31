import {createHydrationObserver} from './hydration-observer.js';

const callbackCauses = new Set([
  'local-edit',
  'replacement',
  'delayed-echo',
  'duplicate',
  'reordered-scene',
  'tombstone-change',
]);

// Runs a labeled trace against the existing observer. Cause labels are supplied
// by the fixture author; scene values alone cannot establish intent or authority.
export function runHydrationTrace(initialElements, steps) {
  const observer = createHydrationObserver(initialElements);
  const records = [];

  for (const step of steps) {
    if (step.kind === 'accept') {
      observer.accept(step.elements);
      records.push({kind: 'accept', label: step.label, candidate: false});
      continue;
    }

    if (step.kind !== 'callback' || !callbackCauses.has(step.cause)) {
      throw new TypeError(`Invalid hydration trace step: ${step.label}`);
    }

    const candidate = observer.observe(step.elements);
    const expectedCandidate = step.cause === 'local-edit';
    records.push({
      kind: 'callback',
      label: step.label,
      cause: step.cause,
      scene: step.elements,
      candidate,
      expectedCandidate,
      outcome: candidate === expectedCandidate
        ? 'matched'
        : candidate ? 'false-positive' : 'missed-edit',
    });
  }

  const callbackRecords = records.filter(({kind}) => kind === 'callback');
  return {
    records,
    missedEdits: callbackRecords.filter(({outcome}) => outcome === 'missed-edit'),
    falsePositives: callbackRecords.filter(({outcome}) => outcome === 'false-positive'),
  };
}
