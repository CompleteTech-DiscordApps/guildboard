const AGGREGATE = "aggregate";
const NOT_APPLICABLE = "not_applicable";
const DIMENSION = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/;
const UTC_INSTANT = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/;

function validInstant(value) {
  return typeof value === "string" && UTC_INSTANT.test(value) &&
    Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;
}

function validDimension(value) {
  return typeof value === "string" && DIMENSION.test(value);
}

function normalizeRules(rules) {
  if (!Array.isArray(rules)) return;
  const normalized = new Map();
  for (const rule of rules) {
    if (
      !rule || typeof rule !== "object" ||
      !validDimension(rule.id) || typeof rule.enabled !== "boolean" ||
      !Array.isArray(rule.profiles) || rule.profiles.length === 0 ||
      !rule.profiles.every(validDimension) || new Set(rule.profiles).size !== rule.profiles.length ||
      (rule.journeys !== null && (!Array.isArray(rule.journeys) ||
        !rule.journeys.every(validDimension) || new Set(rule.journeys).size !== rule.journeys.length)) ||
      (rule.cohorts !== null && (!Array.isArray(rule.cohorts) || rule.cohorts.length === 0 ||
        !rule.cohorts.every(validDimension) || new Set(rule.cohorts).size !== rule.cohorts.length)) ||
      normalized.has(rule.id)
    ) return;
    normalized.set(rule.id, Object.freeze({
      enabled: rule.enabled,
      profiles: new Set(rule.profiles),
      journeys: rule.journeys === null ? null : new Set(rule.journeys),
      cohorts: rule.cohorts === null ? null : new Set(rule.cohorts),
    }));
  }
  return normalized;
}

function incidentView(entry) {
  return Object.freeze({
    rule: entry.rule,
    deployment: entry.deployment,
    profile: entry.profile,
    journey: entry.journey,
    cohort: entry.cohort,
    firstTriggeredAtUtc: entry.firstTriggeredAtUtc,
    latestBreachAtUtc: entry.latestBreachAtUtc,
    observations: entry.observations,
  });
}

// This offline exercise accepts already evaluated synthetic breaches only.
export function createSyntheticIncidentTrackerV1({ capacity, rules } = {}) {
  const approvedRules = normalizeRules(rules);
  if (!Number.isSafeInteger(capacity) || capacity <= 0 || !approvedRules) return;
  const active = new Map();
  let closed = false;

  function observeBreach(observation) {
    if (closed) return Object.freeze({ status: "closed" });
    if (!observation || typeof observation !== "object") return Object.freeze({ status: "invalid_observation" });
    const configured = approvedRules.get(observation.rule);
    if (!configured) return Object.freeze({ status: "missing_configuration" });
    if (!configured.enabled) return Object.freeze({ status: "disabled" });
    if (
      !validDimension(observation.deployment) ||
      !validDimension(observation.profile) || !configured.profiles.has(observation.profile) ||
      !validInstant(observation.triggeredAtUtc) ||
      !validInstant(observation.breachAtUtc)
    ) return Object.freeze({ status: "invalid_observation" });

    const journey = configured.journeys === null
      ? NOT_APPLICABLE
      : observation.journey;
    const cohort = configured.cohorts === null
      ? AGGREGATE
      : observation.cohort;
    if (
      (configured.journeys === null && observation.journey !== undefined && observation.journey !== NOT_APPLICABLE) ||
      (configured.journeys !== null && (!validDimension(journey) || !configured.journeys.has(journey))) ||
      (configured.cohorts === null && observation.cohort !== undefined && observation.cohort !== AGGREGATE) ||
      (configured.cohorts !== null && (!validDimension(cohort) || !configured.cohorts.has(cohort)))
    ) return Object.freeze({ status: "invalid_observation" });

    const keyParts = [observation.rule, observation.deployment, observation.profile, journey, cohort];
    const key = JSON.stringify(keyParts);
    let entry = active.get(key);
    if (!entry) {
      if (active.size >= capacity) return Object.freeze({ status: "capacity_exhausted" });
      entry = {
        rule: observation.rule,
        deployment: observation.deployment,
        profile: observation.profile,
        journey,
        cohort,
        firstTriggeredAtUtc: observation.triggeredAtUtc,
        latestBreachAtUtc: observation.breachAtUtc,
        observations: 0,
      };
      active.set(key, entry);
    } else {
      if (observation.triggeredAtUtc < entry.firstTriggeredAtUtc)
        entry.firstTriggeredAtUtc = observation.triggeredAtUtc;
      if (observation.breachAtUtc > entry.latestBreachAtUtc)
        entry.latestBreachAtUtc = observation.breachAtUtc;
    }
    entry.observations += 1;
    return Object.freeze({
      status: "recorded",
      notify: entry.observations === 1,
      incident: incidentView(entry),
    });
  }

  function snapshot() {
    return Object.freeze([...active.values()].map(incidentView));
  }

  return Object.freeze({
    observeBreach,
    snapshot,
    close() {
      if (closed) return false;
      closed = true;
      active.clear();
      return true;
    },
  });
}

export { AGGREGATE, NOT_APPLICABLE };
