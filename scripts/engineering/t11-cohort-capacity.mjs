const WINDOW_MS = 5 * 60 * 1000;
const MAX_HISTOGRAMS = 4096;
const BOUNDS = Object.freeze({
  peer_echo: Object.freeze({ buckets: Object.freeze([250, 500]), cohort: "collaborative" }),
  board_open: Object.freeze({ buckets: Object.freeze([3000, 5000]), cohorts: Object.freeze(["cold", "warm"]) }),
});
const THRESHOLDS = Object.freeze({
  status: "illustrative",
  peerEchoP95Ms: 250,
  peerEchoP99Ms: 500,
  boardOpenP95Ms: 3000,
  boardOpenP99Ms: 5000,
});
const safeCount = (value) => Number.isSafeInteger(value) && value >= 0;
const canonicalUtc = (value) =>
  typeof value === "string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(value) &&
  Number.isFinite(Date.parse(value)) && new Date(Date.parse(value)).toISOString() === value;

function validateHistogram(row, minimumSamples) {
  if (!row || typeof row !== "object" || Array.isArray(row)) return false;
  if (!canonicalUtc(row.windowStartUtc) || !canonicalUtc(row.windowEndUtc)) return false;
  const start = Date.parse(row.windowStartUtc);
  const end = Date.parse(row.windowEndUtc);
  if (start % WINDOW_MS !== 0 || end - start !== WINDOW_MS) return false;
  if (typeof row.profile !== "string" || row.profile.length < 1 || row.profile.length > 64) return false;
  if (typeof row.cohort !== "string" || row.cohort.length < 1 || row.cohort.length > 32) return false;
  if (row.journey !== "peer_echo" && row.journey !== "board_open") return false;
  if (row.journey === "peer_echo") {
    if (row.cohort !== BOUNDS.peer_echo.cohort || typeof row.peer !== "string" ||
      row.peer.length < 1 || row.peer.length > 64) return false;
  } else if (!BOUNDS.board_open.cohorts.includes(row.cohort) || row.peer !== undefined) return false;
  const expected = BOUNDS[row.journey].buckets;
  if (!Array.isArray(row.buckets) || row.buckets.length !== expected.length ||
    row.buckets.some((value, index) => value !== expected[index])) return false;
  if (!Array.isArray(row.counts) || row.counts.length !== expected.length ||
    !row.counts.every(safeCount) || row.counts[0] > row.counts[1]) return false;
  return safeCount(row.total) && row.total >= minimumSamples && row.counts[1] <= row.total;
}

function assessment(rows, minimumSamples) {
  if (!Array.isArray(rows) || rows.length === 0 || rows.length > MAX_HISTOGRAMS ||
    !Number.isSafeInteger(minimumSamples) || minimumSamples < 1) return insufficient();
  if (!rows.every((row) => validateHistogram(row, minimumSamples))) return insufficient();

  const groups = new Map();
  for (const row of rows) {
    const key = JSON.stringify([row.journey, row.cohort, row.profile, row.peer ?? null]);
    const group = groups.get(key) ?? [];
    group.push(row);
    groups.set(key, group);
  }
  const candidates = [];
  let overlap = false;
  for (const group of groups.values()) {
    group.sort((a, b) => Date.parse(a.windowStartUtc) - Date.parse(b.windowStartUtc));
    for (let index = 1; index < group.length; index++) {
      const previousEnd = Date.parse(group[index - 1].windowEndUtc);
      const currentStart = Date.parse(group[index].windowStartUtc);
      if (currentStart < previousEnd) overlap = true;
      if (currentStart === Date.parse(group[index - 1].windowStartUtc)) overlap = true;
      if (currentStart !== previousEnd) continue;
      const breaches = (row) => {
        const result = [];
        if (BigInt(row.counts[0]) * 100n < BigInt(row.total) * 95n) result.push("p95");
        if (BigInt(row.counts[1]) * 100n < BigInt(row.total) * 99n) result.push("p99");
        return result;
      };
      const first = breaches(group[index - 1]);
      const second = breaches(group[index]);
      const common = first.filter((reason) => second.includes(reason));
      if (common.length) {
        const item = { journey: group[index].journey, cohort: group[index].cohort,
          profile: group[index].profile, breaches: Object.freeze(common) };
        if (group[index].journey === "peer_echo") item.peer = group[index].peer;
        candidates.push(Object.freeze(item));
      }
    }
  }
  if (overlap) return insufficient();
  candidates.sort((a, b) => `${a.journey}:${a.cohort}:${a.peer ?? ""}:${a.profile}`
    .localeCompare(`${b.journey}:${b.cohort}:${b.peer ?? ""}:${b.profile}`));
  return Object.freeze({
    status: candidates.length ? "capacity_candidate" : "no_candidate",
    evidenceLevel: "synthetic",
    thresholds: THRESHOLDS,
    candidates: Object.freeze(candidates),
  });
}

function insufficient() {
  return Object.freeze({
    status: "insufficient_evidence",
    evidenceLevel: "synthetic",
    thresholds: THRESHOLDS,
    candidates: Object.freeze([]),
  });
}

// Pure offline evaluation only. It retains no state and has no alert or delivery port.
export function evaluateT11CohortCapacityV1(histograms, { minimumSamples } = {}) {
  return assessment(histograms, minimumSamples);
}
