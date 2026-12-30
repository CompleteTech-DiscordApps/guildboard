const MAX_SAFE = Number.MAX_SAFE_INTEGER;
const EXCLUDED_REASONS = Object.freeze([
  "authorizationDenied",
  "abuse",
  "outOfProfile",
]);

const isCount = (value) => Number.isSafeInteger(value) && value >= 0;
const isRecord = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

function ownValue(object, key) {
  const descriptor = Object.getOwnPropertyDescriptor(object, key);
  return descriptor && Object.hasOwn(descriptor, "value") ? descriptor.value : undefined;
}

function exactRate(numerator, denominator) {
  return Object.freeze({
    numerator,
    denominator,
    rate: denominator === 0 ? undefined : numerator / denominator,
  });
}

// Synthetic arithmetic only: callers own observation eligibility and evidence quality.
export function summarizeSyntheticJourneyCoverageV1(input) {
  if (!isRecord(input)) return undefined;

  const journey = ownValue(input, "journey");
  const good = ownValue(input, "good");
  const bad = ownValue(input, "bad");
  const eligibleUnknown = ownValue(input, "eligibleUnknown");
  const unknownEligibility = ownValue(input, "unknownEligibility");
  const excluded = ownValue(input, "excluded");
  if (journey !== "board-open" && journey !== "edit") return undefined;
  if (![good, bad, eligibleUnknown, unknownEligibility].every(isCount)) return undefined;
  if (!isRecord(excluded)) return undefined;

  const excludedReasons = {};
  let excludedTotal = 0;
  for (const reason of EXCLUDED_REASONS) {
    const count = ownValue(excluded, reason);
    if (!isCount(count) || !Number.isSafeInteger(excludedTotal + count)) return undefined;
    excludedReasons[reason] = count;
    excludedTotal += count;
  }
  if (Reflect.ownKeys(excluded).length !== EXCLUDED_REASONS.length) return undefined;

  const eligible = good + bad + eligibleUnknown;
  const upperNumerator = good + eligibleUnknown;
  if (!Number.isSafeInteger(eligible) || !Number.isSafeInteger(upperNumerator)) return undefined;

  return Object.freeze({
    version: 1,
    journey,
    good,
    bad,
    eligibleUnknown,
    eligible,
    unknownEligibility,
    excluded: Object.freeze({ total: excludedTotal, reasons: Object.freeze(excludedReasons) }),
    lower: exactRate(good, eligible),
    upper: exactRate(upperNumerator, eligible),
    defined: eligible > 0,
    complete: eligibleUnknown === 0 && unknownEligibility === 0,
  });
}
