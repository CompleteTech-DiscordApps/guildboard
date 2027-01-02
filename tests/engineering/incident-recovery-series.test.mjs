import assert from "node:assert/strict";
import { test } from "node:test";
import { evaluateSyntheticIncidentRecoveryV1 } from "../../scripts/engineering/t11-synthetic-recovery-series.mjs";

const minute = 60_000;
const identity = {
  id: "journey-rule-1",
  source: "synthetic-probe",
  deployment: "deploy-a",
  profile: "profile-a",
  journey: "board_open",
  cohort: "collaborative",
};
const rule = { ...identity, enabled: true, journeyRule: true };
const incident = { ...identity, latestBreachAt: 0 };
const config = {
  now: 4 * minute,
  freshnessMs: 3 * minute,
  durationMs: 2 * minute,
  minimumSamples: 2,
  maximumBadRate: 0.25,
};

function windowAt(start, outcomes = ["good", "good"], overrides = {}) {
  return {
    ...identity,
    start,
    end: start + minute,
    observations: outcomes.map((outcome, index) => ({
      at: start + index * 30_000,
      outcome,
    })),
    ...overrides,
  };
}

function evaluate(windows, ruleOverride = {}, incidentOverride = {}, configOverride = {}) {
  return evaluateSyntheticIncidentRecoveryV1(
    { ...rule, ...ruleOverride },
    { ...incident, ...incidentOverride },
    windows,
    { ...config, ...configOverride },
  );
}

function staysOpen(result, reason) {
  assert.equal(result.scope, "synthetic");
  assert.equal(result.keepOpen, true);
  assert.equal(result.reason, reason);
}

for (const journey of ["board_open", "edit"]) {
  test(`clears ${journey} only on fresh complete consecutive recovery windows`, () => {
    const scopedRule = { ...rule, journey };
    const scopedIncident = { ...incident, journey };
    const windows = [windowAt(minute, undefined, { journey }), windowAt(2 * minute, undefined, { journey })];
    const result = evaluateSyntheticIncidentRecoveryV1(
      scopedRule,
      scopedIncident,
      windows,
      config,
    );
    assert.deepEqual(result, {
      scope: "synthetic",
      keepOpen: false,
      windowsEvaluated: 2,
      samples: 4,
      badSamples: 0,
    });
  });
}

test("an intervening breach keeps the active alert open", () => {
  staysOpen(evaluate([windowAt(minute), windowAt(2 * minute)], {}, { latestBreachAt: minute + 1 }), "intervening_breach");
});

test("a missing interval breaks consecutive recovery evidence", () => {
  staysOpen(evaluate([windowAt(minute), windowAt(3 * minute)]), "nonconsecutive_windows");
});

test("overlapping recovery windows are rejected", () => {
  staysOpen(evaluate([windowAt(minute), windowAt(minute)]), "invalid_evidence");
});

test("stale observations cannot clear an active alert", () => {
  staysOpen(evaluate([windowAt(minute), windowAt(2 * minute)], {}, {}, { now: 5 * minute, freshnessMs: minute }), "stale_evidence");
});

test("mixed cohorts keep recovery evidence inapplicable", () => {
  staysOpen(evaluate([windowAt(minute), windowAt(2 * minute, ["good", "good"], { cohort: "solo" })]), "identity_mismatch");
});

test("a bad rate exactly at the caller supplied threshold is recoverable", () => {
  const result = evaluate([windowAt(minute, ["bad", "good"]), windowAt(2 * minute)], {}, {}, { maximumBadRate: 0.5 });
  assert.equal(result.keepOpen, false);
});

test("a bad rate above the caller supplied threshold keeps the alert open", () => {
  staysOpen(evaluate([windowAt(minute, ["bad", "bad"]), windowAt(2 * minute)]), "recovery_threshold_not_met");
});

test("identity mismatches are rejected before reading any samples", () => {
  let sampleReads = 0;
  const guardedWindow = new Proxy(windowAt(minute), {
    get(target, key, receiver) {
      if (key === "observations") sampleReads++;
      return Reflect.get(target, key, receiver);
    },
  });
  staysOpen(evaluate([guardedWindow, windowAt(2 * minute)], {}, { deployment: "other-deploy" }), "identity_mismatch");
  assert.equal(sampleReads, 0);
});

test("source, deployment, profile, journey, cohort and rule identity must all match", () => {
  for (const field of ["source", "deployment", "profile", "journey", "cohort", "id"]) {
    const mismatch = windowAt(minute, ["good", "good"], { [field]: `other-${field}` });
    staysOpen(evaluate([mismatch, windowAt(2 * minute)]), "identity_mismatch");
  }
});
