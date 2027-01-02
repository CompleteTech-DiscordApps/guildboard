const EXCLUSION_REASONS = new Set([
  "authorization_denied",
  "abuse",
  "out_of_profile",
  "unsupported_client",
]);
const COHORTS = new Set(["cold", "warm", "unknown"]);
const isTime = (value) => Number.isSafeInteger(value) && value >= 0;
const isAssetId = (value) => typeof value === "string" && value.length > 0;

// Synthetic, single-trial observer. Every timestamp shares the caller's monotonic
// clock and is relative to the supported client launch supplied at construction.
export function createSyntheticBoardOpenTrialV1({
  startedAtMs,
  deadlineMs,
  cohort,
  requiredAssets,
  eligibility = "eligible",
} = {}) {
  if (
    !isTime(startedAtMs) ||
    !isTime(deadlineMs) ||
    !COHORTS.has(cohort) ||
    !Array.isArray(requiredAssets) ||
    (eligibility !== "eligible" && eligibility !== "unknown")
  )
    return;

  const required = new Set();
  for (const assetId of requiredAssets) {
    if (!isAssetId(assetId) || required.has(assetId)) return;
    required.add(assetId);
  }
  const deadlineAtMs = startedAtMs + deadlineMs;
  if (!Number.isSafeInteger(deadlineAtMs)) return;

  let lastEventAtMs = startedAtMs;
  let boardUsableAtMs;
  const assetsAtMs = new Map();
  let terminal;
  let closed = false;

  function acceptTime(atMs) {
    if (!isTime(atMs) || atMs < lastEventAtMs) return false;
    lastEventAtMs = atMs;
    return true;
  }

  function completionAtMs() {
    if (boardUsableAtMs === undefined || assetsAtMs.size !== required.size) return;
    let completed = boardUsableAtMs;
    for (const atMs of assetsAtMs.values()) completed = Math.max(completed, atMs);
    return completed;
  }

  return Object.freeze({
    observeBoardUsable(atMs) {
      if (closed || boardUsableAtMs !== undefined || !acceptTime(atMs)) return false;
      boardUsableAtMs = atMs;
      return true;
    },
    observeAssetComplete(assetId, atMs) {
      if (closed || !required.has(assetId) || assetsAtMs.has(assetId)) return false;
      if (!acceptTime(atMs)) return false;
      assetsAtMs.set(assetId, atMs);
      return true;
    },
    exclude(reason) {
      if (closed || terminal || !EXCLUSION_REASONS.has(reason)) return false;
      terminal = { outcome: "excluded", reason };
      return true;
    },
    recordDependencyFailure(atMs) {
      if (closed || terminal || !acceptTime(atMs)) return false;
      terminal = { outcome: eligibility === "eligible" ? "dependency_failure" : "coverage_missing" };
      return true;
    },
    finalize({ atMs, coverageComplete } = {}) {
      if (closed || !isTime(atMs) || atMs < lastEventAtMs || typeof coverageComplete !== "boolean")
        return;
      closed = true;
      const base = { scope: "synthetic", cohort };
      if (terminal) return Object.freeze({ ...base, ...terminal });
      if (eligibility !== "eligible" || !coverageComplete)
        return Object.freeze({ ...base, outcome: "coverage_missing" });
      const completedAtMs = completionAtMs();
      if (completedAtMs !== undefined) {
        const outcome = completedAtMs <= deadlineAtMs ? "good" : "deadline_miss";
        return Object.freeze({
          ...base,
          outcome,
          elapsedMs: completedAtMs - startedAtMs,
        });
      }
      if (atMs < deadlineAtMs)
        return Object.freeze({ ...base, outcome: "pending" });
      return Object.freeze({ ...base, outcome: "deadline_miss" });
    },
  });
}
