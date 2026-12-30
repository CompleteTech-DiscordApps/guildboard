import assert from "node:assert/strict";
import { test } from "node:test";
import {
  AGGREGATE,
  NOT_APPLICABLE,
  createSyntheticIncidentTrackerV1,
} from "../../scripts/engineering/t11-synthetic-incidents.mjs";

const rules = [
  { id: "journey-fast", enabled: true, profiles: ["pilot-a"], journeys: ["board-open"], cohorts: ["solo", "collaborative"] },
  { id: "backup-job", enabled: true, profiles: ["recovery-a"], journeys: null, cohorts: null },
  { id: "disabled-rule", enabled: false, profiles: ["pilot-a"], journeys: ["edit"], cohorts: ["solo"] },
];

function tracker(capacity = 8, configuredRules = rules) {
  return createSyntheticIncidentTrackerV1({ capacity, rules: configuredRules });
}

function breach(overrides = {}) {
  return {
    rule: "journey-fast",
    deployment: "deploy-a",
    profile: "pilot-a",
    journey: "board-open",
    cohort: "solo",
    triggeredAtUtc: "2026-12-30T10:00:00.000Z",
    breachAtUtc: "2026-12-30T10:01:00.000Z",
    ...overrides,
  };
}

test("isolates interleaved cohorts, deployments, profiles and rules", () => {
  const incidents = tracker();
  assert.equal(incidents.observeBreach(breach()).incident.observations, 1);
  assert.equal(incidents.observeBreach(breach({ cohort: "collaborative" })).incident.observations, 1);
  assert.equal(incidents.observeBreach(breach({ deployment: "deploy-b" })).incident.observations, 1);
  assert.equal(incidents.observeBreach(breach({
    rule: "backup-job", deployment: "deploy-a", profile: "recovery-a",
    journey: undefined, cohort: undefined,
  })).incident.journey, NOT_APPLICABLE);
  assert.equal(incidents.snapshot().length, 4);
  assert.deepEqual(incidents.snapshot().find((entry) => entry.cohort === "aggregate")?.cohort, AGGREGATE);
  assert.equal(incidents.snapshot().find((entry) => entry.deployment === "deploy-a" && entry.cohort === "solo").observations, 1);
  assert.equal(incidents.snapshot().find((entry) => entry.deployment === "deploy-a" && entry.cohort === "collaborative").observations, 1);
});

test("keeps earliest trigger and latest breach by timestamp in either arrival order", () => {
  const olderFirst = tracker();
  olderFirst.observeBreach(breach({ triggeredAtUtc: "2026-12-30T09:00:00.000Z", breachAtUtc: "2026-12-30T09:01:00.000Z" }));
  const resultA = olderFirst.observeBreach(breach({ triggeredAtUtc: "2026-12-30T09:30:00.000Z", breachAtUtc: "2026-12-30T09:31:00.000Z" }));

  const newerFirst = tracker();
  newerFirst.observeBreach(breach({ triggeredAtUtc: "2026-12-30T09:30:00.000Z", breachAtUtc: "2026-12-30T09:31:00.000Z" }));
  const resultB = newerFirst.observeBreach(breach({ triggeredAtUtc: "2026-12-30T09:00:00.000Z", breachAtUtc: "2026-12-30T09:01:00.000Z" }));

  for (const result of [resultA, resultB]) {
    assert.equal(result.incident.firstTriggeredAtUtc, "2026-12-30T09:00:00.000Z");
    assert.equal(result.incident.latestBreachAtUtc, "2026-12-30T09:31:00.000Z");
    assert.equal(result.incident.observations, 2);
  }
});

test("suppresses repeat notification while counting every accepted breach", () => {
  const incidents = tracker();
  assert.equal(incidents.observeBreach(breach()).notify, true);
  const repeated = incidents.observeBreach(breach({ breachAtUtc: "2026-12-30T10:02:00.000Z" }));
  assert.equal(repeated.notify, false);
  assert.equal(repeated.incident.observations, 2);
  assert.equal(repeated.incident.latestBreachAtUtc, "2026-12-30T10:02:00.000Z");
});

test("reports missing configuration and disabled rules without allocating capacity", () => {
  const incidents = tracker(1);
  assert.deepEqual(incidents.observeBreach(breach({ rule: "missing-rule" })), { status: "missing_configuration" });
  assert.deepEqual(incidents.observeBreach(breach({
    rule: "disabled-rule", journey: "edit", cohort: "solo",
  })), { status: "disabled" });
  assert.equal(incidents.snapshot().length, 0);
  assert.equal(incidents.observeBreach(breach()).status, "recorded");
});

test("capacity boundary refuses a new incident and preserves all active entries", () => {
  const incidents = tracker(2);
  incidents.observeBreach(breach());
  incidents.observeBreach(breach({ deployment: "deploy-b" }));
  const before = incidents.snapshot();
  assert.deepEqual(incidents.observeBreach(breach({ cohort: "collaborative" })), { status: "capacity_exhausted" });
  assert.deepEqual(incidents.snapshot(), before);
  assert.equal(incidents.observeBreach(breach({ deployment: "deploy-b", breachAtUtc: "2026-12-30T10:02:00.000Z" })).incident.observations, 2);
  assert.equal(incidents.snapshot().length, 2);
});

test("uses aggregate and inapplicable values only for configured rule scopes", () => {
  const incidents = tracker();
  const result = incidents.observeBreach(breach({
    rule: "backup-job", profile: "recovery-a", journey: undefined, cohort: undefined,
  }));
  assert.equal(result.incident.journey, NOT_APPLICABLE);
  assert.equal(result.incident.cohort, AGGREGATE);
  assert.equal(incidents.observeBreach(breach({ cohort: "aggregate" })).status, "invalid_observation");
  assert.equal(incidents.observeBreach(breach({ journey: "not_applicable" })).status, "invalid_observation");
});

test("validates configuration, approved dimensions and timestamps", () => {
  for (const options of [
    {},
    { capacity: 0, rules },
    { capacity: 1.5, rules },
    { capacity: 1, rules: undefined },
    { capacity: 1, rules: [{ ...rules[0], id: "bad id" }] },
    { capacity: 1, rules: [{ ...rules[0], profiles: ["pilot-a", "pilot-a"] }] },
  ]) assert.equal(createSyntheticIncidentTrackerV1(options), undefined);

  const incidents = tracker();
  assert.equal(incidents.observeBreach(breach({ profile: "unapproved" })).status, "invalid_observation");
  assert.equal(incidents.observeBreach(breach({ cohort: "unapproved" })).status, "invalid_observation");
  assert.equal(incidents.observeBreach(breach({ triggeredAtUtc: "2026-02-30T10:00:00.000Z" })).status, "invalid_observation");
  assert.equal(incidents.observeBreach(breach({ breachAtUtc: "2026-12-30T10:01:00Z" })).status, "invalid_observation");
  assert.equal(incidents.snapshot().length, 0);
});

test("returns immutable snapshots and closes explicitly", () => {
  const incidents = tracker();
  incidents.observeBreach(breach());
  const snapshot = incidents.snapshot();
  assert.ok(Object.isFrozen(snapshot));
  assert.ok(Object.isFrozen(snapshot[0]));
  assert.throws(() => snapshot.push({}), TypeError);
  assert.equal(incidents.close(), true);
  assert.equal(incidents.close(), false);
  assert.deepEqual(incidents.observeBreach(breach()), { status: "closed" });
  assert.deepEqual(incidents.snapshot(), []);
});
