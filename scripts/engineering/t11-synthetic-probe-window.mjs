import { types } from "node:util";

// Pure fixture: epoch milliseconds, half-open window, one expected probe per UTC minute.
// Invalid declarations or observations yield no result, rather than partial evidence.
const MINUTE_MS = 60_000;
const MAX_MINUTES = 525_600;
const isMinute = (value) => Number.isSafeInteger(value) && value >= 0 && value % MINUTE_MS === 0;

const isRecord = (value) => value !== null && typeof value === "object" && !types.isProxy(value);

// All required values must be defined. Never invoke getters or follow prototypes.
function ownData(object, key) {
  const descriptor = Object.getOwnPropertyDescriptor(object, key);
  return descriptor && Object.hasOwn(descriptor, "value") ? descriptor.value : undefined;
}

export function evaluateSyntheticProbeWindowV1(window, observations) {
  if (!isRecord(window)) return;
  const start = ownData(window, "start");
  const end = ownData(window, "end");
  const schedule = ownData(window, "schedule");
  if (
    types.isProxy(schedule) ||
    types.isProxy(observations) ||
    !Array.isArray(schedule) ||
    !Array.isArray(observations)
  )
    return;
  const scheduleLength = schedule.length;
  const observationLength = observations.length;
  if (
    !isMinute(start) ||
    !isMinute(end) ||
    end < start ||
    end - start > MAX_MINUTES * MINUTE_MS ||
    scheduleLength !== (end - start) / MINUTE_MS ||
    observationLength > scheduleLength
  )
    return;

  const scheduled = new Set();
  for (let index = 0; index < scheduleLength; index++) {
    const time = ownData(schedule, index);
    if (!isMinute(time) || time < start || time >= end || scheduled.has(time)) return;
    scheduled.add(time);
  }
  const seen = new Set();
  let good = 0;
  let failed = 0;
  for (let index = 0; index < observationLength; index++) {
    const observation = ownData(observations, index);
    if (!isRecord(observation)) return;
    const minute = ownData(observation, "minute");
    const outcome = ownData(observation, "outcome");
    if (!scheduled.has(minute) || seen.has(minute) || (outcome !== "good" && outcome !== "failed"))
      return;
    seen.add(minute);
    if (outcome === "good") good++;
    else failed++;
  }
  const denominator = scheduled.size;
  const missing = denominator - seen.size;
  return Object.freeze({
    scope: "synthetic",
    good,
    failed,
    missing,
    denominator,
    coverageComplete: denominator > 0 && missing === 0,
  });
}
