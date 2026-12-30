import test from "node:test";
import assert from "node:assert/strict";
import { evaluateT11CohortCapacityV1 } from "../../scripts/engineering/t11-cohort-capacity.mjs";

const starts = ["2026-12-30T12:00:00.000Z", "2026-12-30T12:05:00.000Z"];
const end = (start) => new Date(Date.parse(start) + 300_000).toISOString();

function row({
  start = starts[0], journey = "peer_echo", cohort = "collaborative", peer,
  profile = "pilot-a", total = 100, counts = [95, 99],
} = {}) {
  const limits = journey === "peer_echo" ? [250, 500] : [3000, 5000];
  if (journey === "peer_echo" && peer === undefined) peer = "peer-a";
  return {
    windowStartUtc: start,
    windowEndUtc: end(start),
    profile,
    cohort,
    peer,
    journey,
    buckets: limits,
    counts,
    total,
  };
}

function pair(options = {}) {
  return [row(options), row({ ...options, start: starts[1] })];
}

test("exact percentile equality meets illustrative peer-echo and board-open limits", () => {
  const rows = [
    ...pair({ journey: "peer_echo", counts: [95, 99] }),
    ...pair({ journey: "board_open", cohort: "cold", counts: [95, 99] }),
    ...pair({ journey: "board_open", cohort: "warm", counts: [95, 99] }),
  ];
  const result = evaluateT11CohortCapacityV1(rows, { minimumSamples: 100 });
  assert.equal(result.status, "no_candidate");
  assert.equal(result.evidenceLevel, "synthetic");
  assert.deepEqual(result.candidates, []);
});

test("one sample beyond either bound breaches exactly and needs the same breach twice", () => {
  const rows = [
    row({ counts: [94, 98] }), row({ start: starts[1], counts: [94, 98] }),
    row({ journey: "board_open", cohort: "cold", counts: [95, 98] }),
    row({ journey: "board_open", cohort: "cold", start: starts[1], counts: [95, 98] }),
  ];
  const result = evaluateT11CohortCapacityV1(rows, { minimumSamples: 100 });
  assert.equal(result.status, "capacity_candidate");
  assert.deepEqual(result.candidates.map(({ journey, cohort, breaches }) => [journey, cohort, breaches]), [
    ["board_open", "cold", ["p99"]],
    ["peer_echo", "collaborative", ["p95", "p99"]],
  ]);
});

test("cold and warm opens remain separate and healthy interleaved peers do not mask a breach", () => {
  const rows = [
    ...pair({ peer: "peer-a", counts: [94, 99] }),
    ...pair({ peer: "peer-b", counts: [100, 100] }),
    ...pair({ journey: "board_open", cohort: "cold", counts: [100, 100] }),
    ...pair({ journey: "board_open", cohort: "warm", counts: [94, 99] }),
  ];
  const result = evaluateT11CohortCapacityV1(rows, { minimumSamples: 100 });
  assert.equal(result.status, "capacity_candidate");
  assert.deepEqual(result.candidates.map(({ journey, cohort, peer }) => [journey, cohort, peer]), [
    ["board_open", "warm", undefined],
    ["peer_echo", "collaborative", "peer-a"],
  ]);
});

test("missing buckets, insufficient samples, and profile changes cannot form a candidate", () => {
  const incomplete = pair({ counts: [94, 98] });
  incomplete[1] = { ...incomplete[1], buckets: [250] };
  assert.equal(evaluateT11CohortCapacityV1(incomplete, { minimumSamples: 100 }).status, "insufficient_evidence");

  assert.equal(
    evaluateT11CohortCapacityV1(pair({ total: 99, counts: [93, 97] }), { minimumSamples: 100 }).status,
    "insufficient_evidence",
  );

  const switched = pair({ counts: [94, 98] });
  switched[1] = { ...switched[1], profile: "pilot-b" };
  assert.equal(evaluateT11CohortCapacityV1(switched, { minimumSamples: 100 }).status, "no_candidate");
});

test("overlapping, duplicate, or nonconsecutive windows are incomplete", () => {
  const overlap = pair({ counts: [94, 98] });
  overlap[1] = { ...overlap[1], windowStartUtc: "2026-12-30T12:04:00.000Z", windowEndUtc: "2026-12-30T12:09:00.000Z" };
  assert.equal(evaluateT11CohortCapacityV1(overlap, { minimumSamples: 100 }).status, "insufficient_evidence");

  const gap = [row({ counts: [94, 98] }), row({ start: "2026-12-30T12:10:00.000Z", counts: [94, 98] })];
  assert.equal(evaluateT11CohortCapacityV1(gap, { minimumSamples: 100 }).status, "no_candidate");
});

test("invalid inputs are rejected without mutation or alert-like output", () => {
  for (const [rows, options] of [
    [[], { minimumSamples: 1 }],
    [pair(), { minimumSamples: 0 }],
    [[{ ...row(), counts: [100, 99] }, row({ start: starts[1] })], { minimumSamples: 100 }],
  ]) assert.equal(evaluateT11CohortCapacityV1(rows, options).status, "insufficient_evidence");
  assert.deepEqual(Object.keys(evaluateT11CohortCapacityV1(pair(), { minimumSamples: 100 })).sort(), [
    "candidates", "evidenceLevel", "status", "thresholds",
  ]);
});
