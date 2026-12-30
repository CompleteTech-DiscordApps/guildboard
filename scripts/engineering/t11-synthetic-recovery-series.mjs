import { types } from "node:util";

// Offline T11 evidence evaluator. Times are UTC epoch milliseconds. Each
// recovery window is one half-open minute with two ordered observations.
const MINUTE_MS = 60_000;
const MAX_WINDOWS = 1_440;
const MAX_SAMPLES = 100_000;
const REASONS = Object.freeze({
  invalid: "invalid_evidence",
  identity: "identity_mismatch",
  stale: "stale_evidence",
  incomplete: "incomplete_window",
  gap: "nonconsecutive_windows",
  breach: "intervening_breach",
  volume: "insufficient_volume",
  threshold: "recovery_threshold_not_met",
  duration: "insufficient_duration",
});

const isRecord = (value) => value !== null && typeof value === "object" && !types.isProxy(value);
function own(object, key) {
  const descriptor = Object.getOwnPropertyDescriptor(object, key);
  return descriptor && Object.hasOwn(descriptor, "value") ? descriptor.value : undefined;
}
const finiteTime = (value) => Number.isSafeInteger(value) && value >= 0;
const result = (reason, samples = 0, bad = 0, windows = 0) => Object.freeze({
  scope: "synthetic",
  keepOpen: reason !== undefined,
  ...(reason === undefined ? {} : { reason }),
  windowsEvaluated: windows,
  samples,
  badSamples: bad,
});

/**
 * Evaluate synthetic recovery evidence for one already-active journey alert.
 * rule and incident identity fields are id, source, deployment, profile,
 * journey, and cohort. Every window repeats those fields and has start, end,
 * and observations [{ at, outcome: "good" | "bad" }]. config supplies now,
 * freshnessMs, durationMs, minimumSamples, and maximumBadRate (0..1).
 */
export function evaluateSyntheticIncidentRecoveryV1(rule, incident, windows, config) {
  if (!isRecord(rule) || !isRecord(incident) || !isRecord(config) ||
      types.isProxy(windows) || !Array.isArray(windows)) return result(REASONS.invalid);

  const identityKeys = ["id", "source", "deployment", "profile", "journey", "cohort"];
  const ruleIdentity = Object.create(null);
  const incidentIdentity = Object.create(null);
  for (const key of identityKeys) {
    ruleIdentity[key] = own(rule, key);
    incidentIdentity[key] = own(incident, key);
    if (typeof ruleIdentity[key] !== "string" || !ruleIdentity[key] ||
        typeof incidentIdentity[key] !== "string" || !incidentIdentity[key]) return result(REASONS.invalid);
  }
  if (identityKeys.some((key) => ruleIdentity[key] !== incidentIdentity[key])) return result(REASONS.identity);
  if (own(rule, "enabled") !== true || own(rule, "journeyRule") !== true) return result(REASONS.identity);

  const now = own(config, "now");
  const freshnessMs = own(config, "freshnessMs");
  const durationMs = own(config, "durationMs");
  const minimumSamples = own(config, "minimumSamples");
  const maximumBadRate = own(config, "maximumBadRate");
  const lastBreachAt = own(incident, "latestBreachAt");
  if (!finiteTime(now) || !Number.isSafeInteger(freshnessMs) || freshnessMs < 0 ||
      !Number.isSafeInteger(durationMs) || durationMs <= 0 ||
      !Number.isSafeInteger(minimumSamples) || minimumSamples < 1 ||
      typeof maximumBadRate !== "number" || !Number.isFinite(maximumBadRate) ||
      maximumBadRate < 0 || maximumBadRate > 1 || !finiteTime(lastBreachAt) ||
      windows.length < 1 || windows.length > MAX_WINDOWS) return result(REASONS.invalid);

  // Fence all series identities before reading a single sample.
  for (let index = 0; index < windows.length; index++) {
    const window = own(windows, index);
    if (!isRecord(window)) return result(REASONS.invalid);
    for (const key of identityKeys) {
      if (own(window, key) !== ruleIdentity[key]) return result(REASONS.identity);
    }
  }

  let previousEnd;
  let firstStart;
  let latestEnd;
  let samples = 0;
  let bad = 0;
  for (let index = 0; index < windows.length; index++) {
    const window = own(windows, index);
    const start = own(window, "start");
    const end = own(window, "end");
    const observations = own(window, "observations");
    if (!finiteTime(start) || !finiteTime(end) || end - start !== MINUTE_MS ||
        start % MINUTE_MS !== 0 || end % MINUTE_MS !== 0 ||
        types.isProxy(observations) || !Array.isArray(observations) || observations.length > MAX_SAMPLES)
      return result(REASONS.invalid, samples, bad, index);
    if (index === 0) firstStart = start;
    else if (start < previousEnd) return result(REASONS.invalid, samples, bad, index);
    else if (start !== previousEnd) return result(REASONS.gap, samples, bad, index);
    previousEnd = end;
    latestEnd = end;
    if (start < lastBreachAt) return result(REASONS.breach, samples, bad, index + 1);
    if (observations.length !== 2) return result(REASONS.incomplete, samples, bad, index + 1);
    let windowBad = 0;
    for (let sampleIndex = 0; sampleIndex < observations.length; sampleIndex++) {
      const observation = own(observations, sampleIndex);
      if (!isRecord(observation)) return result(REASONS.invalid, samples, bad, index + 1);
      const at = own(observation, "at");
      const outcome = own(observation, "outcome");
      if (!finiteTime(at) || at < start || at >= end ||
          (sampleIndex > 0 && at <= own(own(observations, sampleIndex - 1), "at")) ||
          (outcome !== "good" && outcome !== "bad"))
        return result(REASONS.invalid, samples, bad, index + 1);
      if (at <= lastBreachAt) return result(REASONS.breach, samples, bad, index + 1);
      samples++;
      if (outcome === "bad") { bad++; windowBad++; }
    }
    const count = observations.length;
    if (count < minimumSamples) return result(REASONS.volume, samples, bad, index + 1);
    if (windowBad / count > maximumBadRate) return result(REASONS.threshold, samples, bad, index + 1);
  }
  if (latestEnd - firstStart < durationMs) return result(REASONS.duration, samples, bad, windows.length);
  if (now < latestEnd || now - latestEnd > freshnessMs) return result(REASONS.stale, samples, bad, windows.length);
  return result(undefined, samples, bad, windows.length);
}
