import assert from "node:assert/strict";
import { test } from "node:test";
import { evaluateSyntheticBackupDeadlinesV1 } from "../../scripts/engineering/t11-backup-deadlines.mjs";

const base = {
  evaluationTimeMs: 1_000,
  approvedLimits: { finishGraceMs: 100, maxPointAgeMs: 500 },
  expectedJobs: [{ job: "nightly", deployment: "deploy-a", profile: "prod-a", dueAtMs: 900 }],
  attempts: [],
};
const point = (timestampMs = 700) => ({
  independentlyVerified: true,
  job: "nightly",
  deployment: "deploy-a",
  profile: "prod-a",
  timestampMs,
});
const attempt = (overrides = {}) => ({
  job: "nightly",
  deployment: "deploy-a",
  profile: "prod-a",
  outcome: "succeeded",
  completedAtMs: 950,
  observedAtMs: 960,
  point: point(),
  ...overrides,
});

test("evaluates completion deadline and verified-point age at their separate timestamps", () => {
  const result = evaluateSyntheticBackupDeadlinesV1({ ...base, attempts: [attempt()] });
  assert.deepEqual(result.jobs[0], {
    job: "nightly",
    deployment: "deploy-a",
    profile: "prod-a",
    attemptOutcome: "succeeded",
    finishDeadline: "met",
    verifiedPointAge: "fresh",
    pointTimestampMs: 700,
    pointAgeMs: 300,
    investigationRequired: false,
  });
});

test("reports an absent expected job after its deadline and before that deadline as pending", () => {
  assert.equal(evaluateSyntheticBackupDeadlinesV1(base).jobs[0].attemptOutcome, "missing");
  const early = evaluateSyntheticBackupDeadlinesV1({ ...base, evaluationTimeMs: 999 });
  assert.equal(early.jobs[0].attemptOutcome, "pending");
  assert.equal(early.jobs[0].finishDeadline, "pending");
});

test("keeps the latest failed or interrupted attempt visible with a fresh prior point", () => {
  for (const outcome of ["failed", "interrupted"]) {
    const result = evaluateSyntheticBackupDeadlinesV1({
      ...base,
      attempts: [
        attempt(),
        attempt({ outcome, completedAtMs: undefined, observedAtMs: 990, point: undefined }),
      ],
    });
    assert.equal(result.jobs[0].attemptOutcome, outcome);
    assert.equal(result.jobs[0].verifiedPointAge, "fresh");
    assert.equal(result.jobs[0].investigationRequired, true);
  }
});

test("rejects a verified point later than its attempt completion", () => {
  const result = evaluateSyntheticBackupDeadlinesV1({ ...base, attempts: [attempt({ point: point(951) })] });
  assert.equal(result.jobs[0].verifiedPointAge, "unavailable");
  assert.equal(result.jobs[0].investigationRequired, true);
});

test("threshold equality meets both approved limits", () => {
  const result = evaluateSyntheticBackupDeadlinesV1({
    ...base,
    expectedJobs: [{ ...base.expectedJobs[0], dueAtMs: 900 }],
    attempts: [attempt({ completedAtMs: 1_000, observedAtMs: 1_000, point: point(500) })],
  });
  assert.equal(result.jobs[0].finishDeadline, "met");
  assert.equal(result.jobs[0].verifiedPointAge, "fresh");
});

test("missing approved limits produce unknown assessments without hiding the attempt", () => {
  const result = evaluateSyntheticBackupDeadlinesV1({
    ...base,
    approvedLimits: undefined,
    attempts: [attempt()],
  });
  assert.equal(result.jobs[0].attemptOutcome, "succeeded");
  assert.equal(result.jobs[0].finishDeadline, "unknown_limits");
  assert.equal(result.jobs[0].verifiedPointAge, "unknown_limits");
  assert.equal(result.jobs[0].investigationRequired, true);
});

test("matches only the expected job, deployment and profile", () => {
  const result = evaluateSyntheticBackupDeadlinesV1({
    ...base,
    attempts: [attempt({ deployment: "other", point: undefined })],
  });
  assert.equal(result.jobs[0].attemptOutcome, "missing");
});
