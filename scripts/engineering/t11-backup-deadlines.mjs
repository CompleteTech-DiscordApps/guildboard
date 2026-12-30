import { types } from "node:util";

const isRecord = (value) => value !== null && typeof value === "object" && !types.isProxy(value);
const isTime = (value) => Number.isSafeInteger(value) && value >= 0;

function ownData(object, key) {
  const descriptor = Object.getOwnPropertyDescriptor(object, key);
  return descriptor && Object.hasOwn(descriptor, "value") ? descriptor.value : undefined;
}

function validIdentity(record) {
  return ["job", "deployment", "profile"].every((key) => {
    const value = ownData(record, key);
    return typeof value === "string" && value.length > 0;
  });
}

function matches(left, right) {
  return ["job", "deployment", "profile"].every(
    (key) => ownData(left, key) === ownData(right, key),
  );
}

// Offline synthetic evaluation only. Attempts and independently verified points
// are supplied by the caller; this function performs no I/O or alert delivery.
export function evaluateSyntheticBackupDeadlinesV1(input) {
  if (!isRecord(input)) return;
  const evaluationTimeMs = ownData(input, "evaluationTimeMs");
  const expectedJobs = ownData(input, "expectedJobs");
  const attempts = ownData(input, "attempts");
  const approvedLimits = ownData(input, "approvedLimits");
  if (
    !isTime(evaluationTimeMs) ||
    types.isProxy(expectedJobs) ||
    types.isProxy(attempts) ||
    !Array.isArray(expectedJobs) ||
    !Array.isArray(attempts)
  )
    return;

  let finishGraceMs;
  let maxPointAgeMs;
  if (approvedLimits !== undefined) {
    if (!isRecord(approvedLimits)) return;
    finishGraceMs = ownData(approvedLimits, "finishGraceMs");
    maxPointAgeMs = ownData(approvedLimits, "maxPointAgeMs");
    if (
      (finishGraceMs !== undefined && !isTime(finishGraceMs)) ||
      (maxPointAgeMs !== undefined && !isTime(maxPointAgeMs))
    )
      return;
  }

  const expected = [];
  for (let index = 0; index < expectedJobs.length; index++) {
    const job = ownData(expectedJobs, index);
    if (!isRecord(job) || !validIdentity(job) || !isTime(ownData(job, "dueAtMs"))) return;
    if (expected.some((prior) => matches(prior, job))) return;
    expected.push(job);
  }

  const checkedAttempts = [];
  for (let index = 0; index < attempts.length; index++) {
    const attempt = ownData(attempts, index);
    if (!isRecord(attempt) || !validIdentity(attempt)) return;
    const outcome = ownData(attempt, "outcome");
    const observedAtMs = ownData(attempt, "observedAtMs");
    const completedAtMs = ownData(attempt, "completedAtMs");
    const point = ownData(attempt, "point");
    if (
      !["succeeded", "failed", "interrupted", "unverifiable"].includes(outcome) ||
      !isTime(observedAtMs) ||
      observedAtMs > evaluationTimeMs ||
      (outcome === "succeeded" ? !isTime(completedAtMs) : completedAtMs !== undefined) ||
      (completedAtMs !== undefined && completedAtMs > observedAtMs) ||
      (point !== undefined && !isRecord(point))
    )
      return;
    if (point !== undefined) {
      if (
        ownData(point, "independentlyVerified") !== true ||
        !matches(attempt, point) ||
        !isTime(ownData(point, "timestampMs"))
      )
        return;
    }
    checkedAttempts.push({ attempt, point, observedAtMs, completedAtMs, outcome });
  }

  const jobs = expected.map((job) => {
    const dueAtMs = ownData(job, "dueAtMs");
    const jobAttempts = checkedAttempts.filter(({ attempt }) => matches(job, attempt));
    const latest = jobAttempts.reduce(
      (selected, record) => (!selected || record.observedAtMs > selected.observedAtMs ? record : selected),
      undefined,
    );
    const deadline = finishGraceMs === undefined ? undefined : dueAtMs + finishGraceMs;
    let finishDeadline = "unknown_limits";
    if (deadline !== undefined) {
      if (latest?.outcome === "succeeded") {
        finishDeadline = latest.completedAtMs <= deadline ? "met" : "missed";
      } else if (evaluationTimeMs < deadline) {
        finishDeadline = "pending";
      } else {
        finishDeadline = "missed";
      }
    }

    const verified = jobAttempts
      .filter(
        ({ outcome, point, completedAtMs }) =>
          outcome === "succeeded" &&
          point !== undefined &&
          ownData(point, "timestampMs") <= completedAtMs,
      )
      .sort((left, right) => ownData(right.point, "timestampMs") - ownData(left.point, "timestampMs"));
    const selectedPoint = verified[0]?.point;
    const pointTimestampMs = selectedPoint ? ownData(selectedPoint, "timestampMs") : undefined;
    const pointAgeMs = pointTimestampMs === undefined ? undefined : evaluationTimeMs - pointTimestampMs;
    let verifiedPointAge = "unknown_limits";
    if (maxPointAgeMs !== undefined) {
      verifiedPointAge =
        pointAgeMs === undefined ? "unavailable" : pointAgeMs <= maxPointAgeMs ? "fresh" : "stale";
    }
    const attemptOutcome = latest?.outcome ?? (evaluationTimeMs < (deadline ?? dueAtMs) ? "pending" : "missing");
    const investigationRequired =
      attemptOutcome === "failed" ||
      attemptOutcome === "interrupted" ||
      attemptOutcome === "unverifiable" ||
      attemptOutcome === "missing" ||
      finishDeadline === "missed" ||
      finishDeadline === "unknown_limits" ||
      verifiedPointAge === "stale" ||
      verifiedPointAge === "unavailable" ||
      verifiedPointAge === "unknown_limits";

    return Object.freeze({
      job: ownData(job, "job"),
      deployment: ownData(job, "deployment"),
      profile: ownData(job, "profile"),
      attemptOutcome,
      finishDeadline,
      verifiedPointAge,
      ...(pointTimestampMs === undefined ? {} : { pointTimestampMs, pointAgeMs }),
      investigationRequired,
    });
  });

  return Object.freeze({ scope: "synthetic", jobs: Object.freeze(jobs) });
}
