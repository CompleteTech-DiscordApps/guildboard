import { types } from "node:util";

const MAX_REFERENCE_PART = 128;
const MAX_ATTEMPTS = 100_000;
const EVENTS = new Set([
  "ingress",
  "pre_admission_denial",
  "commit_timeout",
  "receipt_available",
  "sender_delivery",
  "peer_echo",
]);

const isRecord = (value) => value !== null && typeof value === "object" && !types.isProxy(value);

function ownData(object, key) {
  const descriptor = Object.getOwnPropertyDescriptor(object, key);
  return descriptor && Object.hasOwn(descriptor, "value") ? descriptor.value : undefined;
}

function validPart(value) {
  return typeof value === "string" && value.length > 0 && value.length <= MAX_REFERENCE_PART;
}

function readReference(value) {
  if (!isRecord(value)) return;
  const guildId = ownData(value, "guildId");
  const boardId = ownData(value, "boardId");
  const lineageId = ownData(value, "lineageId");
  const operationId = ownData(value, "operationId");
  const attemptId = ownData(value, "attemptId");
  if (![guildId, boardId, lineageId, operationId, attemptId].every(validPart)) return;
  return [guildId, boardId, lineageId, operationId, attemptId];
}

const blankState = () => ({
  times: new Map(),
  reconciliation: false,
  conflicting: false,
});

// Synthetic observer only. It consumes trusted, already-scoped attempt references and
// monotonic timestamps supplied by the caller; it does not instrument application paths.
export function createSyntheticT11CommitIntervalObserverV1({ clockId, maxAttempts = 4096 } = {}) {
  if (!validPart(clockId) || !Number.isSafeInteger(maxAttempts) || maxAttempts < 1 || maxAttempts > MAX_ATTEMPTS)
    return;

  const attempts = new Map();
  let invalidObservations = 0;
  let overflowObservations = 0;

  function observe(observation) {
    if (!isRecord(observation)) {
      invalidObservations++;
      return false;
    }
    const type = ownData(observation, "type");
    const attempt = readReference(ownData(observation, "attempt"));
    const monotonicMs = ownData(observation, "monotonicMs");
    const observedClock = ownData(observation, "clockId");
    const reconciliation = ownData(observation, "reconciliation");
    if (
      !EVENTS.has(type) ||
      !attempt ||
      !Number.isSafeInteger(monotonicMs) ||
      monotonicMs < 0 ||
      observedClock !== clockId ||
      (type === "receipt_available" ? reconciliation !== undefined && typeof reconciliation !== "boolean" : reconciliation !== undefined)
    ) {
      invalidObservations++;
      return false;
    }

    const key = JSON.stringify(attempt);
    let state = attempts.get(key);
    if (!state) {
      if (attempts.size >= maxAttempts) {
        overflowObservations++;
        return false;
      }
      state = blankState();
      attempts.set(key, state);
    }
    const prior = state.times.get(type);
    if (prior !== undefined) {
      state.conflicting = true;
      return false;
    }
    state.times.set(type, monotonicMs);
    if (type === "receipt_available" && reconciliation === true) state.reconciliation = true;
    return true;
  }

  function snapshot() {
    let ingress = 0;
    let preAdmissionDenied = 0;
    let commitTimeout = 0;
    let normalReceiptAvailable = 0;
    let reconciledReceiptAvailable = 0;
    let senderDelivery = 0;
    let peerEcho = 0;
    let missingIngress = 0;
    let missingCompletion = 0;
    let conflicting = 0;
    let clockDiscontinuity = 0;
    let durationCount = 0;
    let durationTotalMs = 0;
    let durationMinMs;
    let durationMaxMs;

    for (const state of attempts.values()) {
      const start = state.times.get("ingress");
      const denial = state.times.get("pre_admission_denial");
      const timeout = state.times.get("commit_timeout");
      const receipt = state.times.get("receipt_available");
      if (start !== undefined) ingress++;
      else if (denial !== undefined || timeout !== undefined || receipt !== undefined) missingIngress++;
      if (denial !== undefined) preAdmissionDenied++;
      if (timeout !== undefined) commitTimeout++;
      if (state.times.has("sender_delivery")) senderDelivery++;
      if (state.times.has("peer_echo")) peerEcho++;

      const hasConflict = state.conflicting || (denial !== undefined && (timeout !== undefined || receipt !== undefined));
      if (hasConflict) conflicting++;

      if (
        start !== undefined &&
        [denial, timeout, receipt].some((time) => time !== undefined && time < start)
      )
        clockDiscontinuity++;

      if (denial === undefined && receipt === undefined) missingCompletion++;
      if (receipt !== undefined) {
        if (timeout !== undefined || state.reconciliation) reconciledReceiptAvailable++;
        else normalReceiptAvailable++;
        if (start !== undefined) {
          const duration = receipt - start;
          if (duration < 0 || (timeout !== undefined && receipt < timeout)) {
            if (duration >= 0 && timeout !== undefined && receipt < timeout) clockDiscontinuity++;
          } else if (!hasConflict) {
            durationCount++;
            if (durationTotalMs <= Number.MAX_SAFE_INTEGER - duration)
              durationTotalMs += duration;
            else durationTotalMs = Number.MAX_SAFE_INTEGER;
            durationMinMs = durationMinMs === undefined ? duration : Math.min(durationMinMs, duration);
            durationMaxMs = durationMaxMs === undefined ? duration : Math.max(durationMaxMs, duration);
          }
        }
      }
    }

    const hasUncertainty =
      invalidObservations > 0 ||
      overflowObservations > 0 ||
      missingIngress > 0 ||
      missingCompletion > 0 ||
      conflicting > 0 ||
      clockDiscontinuity > 0;
    return Object.freeze({
      scope: "synthetic",
      clock: "monotonic",
      attempts: attempts.size,
      counts: Object.freeze({
        ingress,
        preAdmissionDenied,
        commitTimeout,
        normalReceiptAvailable,
        reconciledReceiptAvailable,
        senderDelivery,
        peerEcho,
      }),
      missing: Object.freeze({ ingress: missingIngress, completion: missingCompletion }),
      conflicting,
      clockDiscontinuity,
      invalidObservations,
      overflowObservations,
      latencyMs: Object.freeze({
        count: durationCount,
        total: durationTotalMs,
        min: durationMinMs ?? null,
        max: durationMaxMs ?? null,
      }),
      coverageComplete: attempts.size > 0 && !hasUncertainty,
    });
  }

  return Object.freeze({ observe, snapshot });
}
