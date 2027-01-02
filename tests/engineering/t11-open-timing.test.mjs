import assert from "node:assert/strict";
import { test } from "node:test";
import { createSyntheticBoardOpenTrialV1 } from "../../scripts/engineering/t11-open-timing.mjs";

const trial = (requiredAssets = ["cover", "cursor"], cohort = "cold") =>
  createSyntheticBoardOpenTrialV1({
    startedAtMs: 10_000,
    deadlineMs: 5_000,
    cohort,
    requiredAssets,
  });

test("assets may arrive before the board and use the launch monotonic timeline", () => {
  const observer = trial();
  assert.equal(observer.observeAssetComplete("cover", 10_600), true);
  assert.equal(observer.observeBoardUsable(11_100), true);
  assert.equal(observer.observeAssetComplete("cursor", 11_400), true);
  assert.deepEqual(observer.finalize({ atMs: 11_500, coverageComplete: true }), {
    scope: "synthetic",
    cohort: "cold",
    outcome: "good",
    elapsedMs: 1_400,
  });
});

test("duplicate asset completion is idempotent and does not move completion time", () => {
  const observer = trial(["cover"]);
  observer.observeBoardUsable(10_500);
  assert.equal(observer.observeAssetComplete("cover", 10_700), true);
  assert.equal(observer.observeAssetComplete("cover", 14_900), false);
  assert.deepEqual(observer.finalize({ atMs: 15_000, coverageComplete: true }), {
    scope: "synthetic",
    cohort: "cold",
    outcome: "good",
    elapsedMs: 700,
  });
});

test("empty asset requirements complete when the board becomes usable", () => {
  const observer = trial([], "warm");
  observer.observeBoardUsable(10_250);
  assert.deepEqual(observer.finalize({ atMs: 10_300, coverageComplete: true }), {
    scope: "synthetic",
    cohort: "warm",
    outcome: "good",
    elapsedMs: 250,
  });
});

test("unexpected assets are rejected without satisfying requirements", () => {
  const observer = trial(["cover"]);
  observer.observeBoardUsable(10_500);
  assert.equal(observer.observeAssetComplete("other", 10_600), false);
  assert.deepEqual(observer.finalize({ atMs: 15_000, coverageComplete: true }), {
    scope: "synthetic",
    cohort: "cold",
    outcome: "deadline_miss",
  });
});

test("completion exactly at the trial deadline is good", () => {
  const observer = trial(["cover"]);
  observer.observeAssetComplete("cover", 14_000);
  observer.observeBoardUsable(15_000);
  assert.deepEqual(observer.finalize({ atMs: 15_000, coverageComplete: true }), {
    scope: "synthetic",
    cohort: "cold",
    outcome: "good",
    elapsedMs: 5_000,
  });
});

test("completion just after the deadline is an observed miss", () => {
  const observer = trial(["cover"]);
  observer.observeBoardUsable(14_000);
  observer.observeAssetComplete("cover", 15_001);
  assert.deepEqual(observer.finalize({ atMs: 15_100, coverageComplete: true }), {
    scope: "synthetic",
    cohort: "cold",
    outcome: "deadline_miss",
    elapsedMs: 5_001,
  });
});

test("missing coverage is distinct from a deadline miss", () => {
  const observer = trial(["cover"]);
  observer.observeBoardUsable(14_000);
  assert.deepEqual(observer.finalize({ atMs: 15_000, coverageComplete: false }), {
    scope: "synthetic",
    cohort: "cold",
    outcome: "coverage_missing",
  });
});

test("explicit exclusion and eligible dependency failure have separate outcomes", () => {
  const excluded = trial();
  excluded.exclude("out_of_profile");
  assert.deepEqual(excluded.finalize({ atMs: 10_000, coverageComplete: true }), {
    scope: "synthetic",
    cohort: "cold",
    outcome: "excluded",
    reason: "out_of_profile",
  });

  const failed = trial();
  failed.recordDependencyFailure(10_500);
  assert.deepEqual(failed.finalize({ atMs: 10_500, coverageComplete: true }), {
    scope: "synthetic",
    cohort: "cold",
    outcome: "dependency_failure",
  });
});

test("unknown eligibility and invalid event times cannot be inferred as denial", () => {
  const observer = createSyntheticBoardOpenTrialV1({
    startedAtMs: 10_000,
    deadlineMs: 5_000,
    cohort: "unknown",
    requiredAssets: [],
    eligibility: "unknown",
  });
  assert.equal(observer.observeBoardUsable(9_999), false);
  assert.deepEqual(observer.finalize({ atMs: 15_000, coverageComplete: true }), {
    scope: "synthetic",
    cohort: "unknown",
    outcome: "coverage_missing",
  });
});
