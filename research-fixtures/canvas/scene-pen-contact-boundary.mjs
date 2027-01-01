const MAX_ITEMS = 4096;
const MAX_POINTER_ID_LENGTH = 128;
const kinds = new Set(['begin', 'move', 'hover', 'end', 'cancel']);

const indeterminate = (reason) => ({ status: 'indeterminate', reason });
const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const validRef = (value, length) => Number.isSafeInteger(value) && value >= 0 && value < length;
const validPointer = (value) => typeof value === 'string' && value.length > 0 &&
  value.length <= MAX_POINTER_ID_LENGTH;

/**
 * Audit a bounded synthetic set of pen observations against rendered spans.
 * Sample references are zero-based ordinals into `samples`; coordinates are
 * retained only as input evidence and pressure never determines contact.
 * Diagnostics use input ordinals and do not mutate any supplied record.
 */
export function auditPenContactBoundary(input) {
  if (!isRecord(input) || !Array.isArray(input.samples) ||
      !Array.isArray(input.observations) || !Array.isArray(input.spans) ||
      input.samples.length > MAX_ITEMS || input.observations.length > MAX_ITEMS ||
      input.spans.length > MAX_ITEMS) return indeterminate('invalid-input');

  const { samples, observations, spans } = input;
  for (const sample of samples) {
    if (!isRecord(sample) || !Number.isFinite(sample.x) || !Number.isFinite(sample.y)) {
      return indeterminate('invalid-sample');
    }
  }
  for (const observation of observations) {
    if (!isRecord(observation) || !kinds.has(observation.type) || !validPointer(observation.pointerId)) {
      return indeterminate('invalid-observation');
    }
    if (['begin', 'move', 'hover'].includes(observation.type) &&
        !validRef(observation.sampleRef, samples.length)) return indeterminate('invalid-reference');
    if (observation.sampleRef !== undefined && !validRef(observation.sampleRef, samples.length)) {
      return indeterminate('invalid-reference');
    }
  }
  for (const span of spans) {
    if (!isRecord(span) || !validPointer(span.pointerId) || !Array.isArray(span.sampleRefs) ||
        span.sampleRefs.length > MAX_ITEMS ||
        span.sampleRefs.some((ref) => !validRef(ref, samples.length))) {
      return indeterminate('invalid-reference');
    }
  }

  const active = new Map();
  const cancelled = new Set();
  const intervals = new Map();
  const hoverRefs = new Map();
  const afterCancelRefs = new Map();
  const diagnostics = [];
  let nextIntervalOrdinal = 0;

  const recordContactInterval = (sampleRef, pointerId, intervalOrdinal) => {
    if (!intervals.has(sampleRef)) intervals.set(sampleRef, new Map());
    const pointerIntervals = intervals.get(sampleRef);
    if (!pointerIntervals.has(pointerId)) pointerIntervals.set(pointerId, new Set());
    pointerIntervals.get(pointerId).add(intervalOrdinal);
  };

  observations.forEach((observation, observationOrdinal) => {
    const { type, pointerId, sampleRef } = observation;
    if (type === 'begin') {
      if (active.has(pointerId)) {
        diagnostics.push({ code: 'begin-before-end', observationOrdinal });
      }
      const intervalOrdinal = nextIntervalOrdinal++;
      active.set(pointerId, { intervalOrdinal, beginObservationOrdinal: observationOrdinal });
      cancelled.delete(pointerId);
      recordContactInterval(sampleRef, pointerId, intervalOrdinal);
      return;
    }
    if (type === 'move') {
      const activeContact = active.get(pointerId);
      if (activeContact === undefined) {
        diagnostics.push({ code: 'move-without-contact', observationOrdinal, sampleRefOrdinal: sampleRef });
        if (cancelled.has(pointerId)) {
          if (!afterCancelRefs.has(pointerId)) afterCancelRefs.set(pointerId, new Set());
          afterCancelRefs.get(pointerId).add(sampleRef);
        }
      } else {
        recordContactInterval(sampleRef, pointerId, activeContact.intervalOrdinal);
      }
      return;
    }
    if (type === 'hover') {
      if (!hoverRefs.has(pointerId)) hoverRefs.set(pointerId, new Set());
      hoverRefs.get(pointerId).add(sampleRef);
      // A hover observation is explicit evidence that this pointer is not
      // in contact, so a later move requires another begin observation.
      active.delete(pointerId);
      cancelled.delete(pointerId);
      return;
    }
    if (type === 'end' || type === 'cancel') {
      const activeContact = active.get(pointerId);
      if (activeContact === undefined) {
        diagnostics.push({ code: `${type}-without-contact`, observationOrdinal });
      } else {
        if (type === 'end' && sampleRef !== undefined) {
          recordContactInterval(sampleRef, pointerId, activeContact.intervalOrdinal);
        }
        active.delete(pointerId);
      }
      if (type === 'cancel') cancelled.add(pointerId);
      else cancelled.delete(pointerId);
    }
  });

  active.forEach(({ beginObservationOrdinal }) => {
    diagnostics.push({ code: 'contact-without-end', observationOrdinal: beginObservationOrdinal });
  });

  spans.forEach((span, spanOrdinal) => {
    const contactIntervals = new Set();
    const hover = [];
    const afterCancel = [];
    for (const sampleRef of span.sampleRefs) {
      for (const intervalOrdinal of intervals.get(sampleRef)?.get(span.pointerId) ?? []) {
        contactIntervals.add(intervalOrdinal);
      }
      if (hoverRefs.get(span.pointerId)?.has(sampleRef)) hover.push(sampleRef);
      if (afterCancelRefs.get(span.pointerId)?.has(sampleRef)) afterCancel.push(sampleRef);
    }
    const sampleRefOrdinals = [...new Set(span.sampleRefs)];
    if (contactIntervals.size > 1) diagnostics.push({
      code: 'crosses-lift', spanOrdinal,
      contactIntervalOrdinals: [...contactIntervals].sort((a, b) => a - b), sampleRefOrdinals,
    });
    if (hover.length) diagnostics.push({
      code: 'includes-hover', spanOrdinal, sampleRefOrdinals: [...new Set(hover)],
    });
    if (afterCancel.length) diagnostics.push({
      code: 'continues-after-cancel', spanOrdinal, sampleRefOrdinals: [...new Set(afterCancel)],
    });
  });

  return { status: 'analyzed', diagnostics };
}
