import assert from "node:assert/strict";
import { test } from "node:test";
import { evaluateSyntheticQueueObservationsV1 } from "../../scripts/engineering/t11-queue-observations.mjs";

const intervals = [
  { startUtc: "2026-12-30T10:00:00.000Z", endUtc: "2026-12-30T10:05:00.000Z" },
  { startUtc: "2026-12-30T10:05:00.000Z", endUtc: "2026-12-30T10:10:00.000Z" },
];

function expectedFor(component = "collaboration", queue = "admission") {
  return intervals.map((interval) => ({ component, queue, interval }));
}

function observationsFor(expected, values) {
  return expected.map((item, index) => ({ ...item, ...values[index] }));
}

test("reports depth, capacity and explicit rejections separately and recovers only below the supplied level", () => {
  const expected = expectedFor();
  const result = evaluateSyntheticQueueObservationsV1({
    expected,
    observations: observationsFor(expected, [
      { depth: 2, capacity: 10, rejections: 0 },
      { depth: 3, capacity: 12, rejections: 0 },
    ]),
    recoveryLevel: 0.25,
  });

  assert.equal(result.recovery, "recovered");
  assert.deepEqual(
    result.results.map(({ depth, capacity, fullCapacity, rejections, occupancy }) => ({
      depth,
      capacity,
      fullCapacity,
      rejections,
      occupancy,
    })),
    [
      { depth: 2, capacity: 10, fullCapacity: false, rejections: 0, occupancy: 0.2 },
      { depth: 3, capacity: 12, fullCapacity: false, rejections: 0, occupancy: 0.25 },
    ],
  );
  assert.equal(Object.isFrozen(result), true);
  assert.equal(Object.isFrozen(result.results[0]), true);
});

test("a drained queue with a recent explicit rejection is not recovered", () => {
  const expected = expectedFor();
  const result = evaluateSyntheticQueueObservationsV1({
    expected,
    observations: observationsFor(expected, [
      { depth: 0, capacity: 8, rejections: 1 },
      { depth: 0, capacity: 8, rejections: 0 },
    ]),
    recoveryLevel: 0,
  });

  assert.equal(result.recovery, "not_recovered");
  assert.equal(result.results[0].depth, 0);
  assert.equal(result.results[0].rejections, 1);
});

test("missing rejection evidence leaves the sample incomplete and recovery unknown", () => {
  const expected = expectedFor();
  const observations = observationsFor(expected, [
    { depth: 0, capacity: 8, rejections: 0 },
    { depth: 0, capacity: 8 },
  ]);
  const result = evaluateSyntheticQueueObservationsV1({
    expected,
    observations,
    recoveryLevel: 0.2,
  });

  assert.equal(result.recovery, "unknown");
  assert.equal(result.results[1].evidenceComplete, false);
  assert.equal(result.results[1].rejections, null);
  assert.equal(result.results[1].fullCapacity, null);
});

test("zero capacity is visible but cannot establish occupancy or recovery", () => {
  const expected = expectedFor();
  const result = evaluateSyntheticQueueObservationsV1({
    expected,
    observations: observationsFor(expected, [
      { depth: 0, capacity: 0, rejections: 0 },
      { depth: 0, capacity: 8, rejections: 0 },
    ]),
    recoveryLevel: 0.2,
  });

  assert.equal(result.results[0].evidenceComplete, true);
  assert.equal(result.results[0].capacity, 0);
  assert.equal(result.results[0].occupancy, null);
  assert.equal(result.results[0].fullCapacity, null);
  assert.equal(result.recovery, "not_recovered");
});

test("a component mismatch cannot fill an expected queue observation", () => {
  const expected = expectedFor("collaboration", "output");
  const observations = observationsFor(expected, [
    { component: "api", depth: 0, capacity: 8, rejections: 0 },
    { component: "collaboration", depth: 0, capacity: 8, rejections: 0 },
  ]);
  const result = evaluateSyntheticQueueObservationsV1({
    expected,
    observations,
    recoveryLevel: 0.2,
  });

  assert.equal(result.results[0].evidenceComplete, false);
  assert.equal(result.results[1].evidenceComplete, true);
  assert.equal(result.recovery, "unknown");
});

test("changing capacity is evaluated per matching interval without hiding full-capacity pressure", () => {
  const expected = expectedFor();
  const result = evaluateSyntheticQueueObservationsV1({
    expected,
    observations: observationsFor(expected, [
      { depth: 10, capacity: 10, rejections: 2 },
      { depth: 2, capacity: 20, rejections: 0 },
    ]),
    recoveryLevel: 0.2,
  });

  assert.equal(result.results[0].fullCapacity, true);
  assert.equal(result.results[0].rejections, 2);
  assert.equal(result.results[1].fullCapacity, false);
  assert.equal(result.results[1].capacity, 20);
  assert.equal(result.recovery, "not_recovered");
});

test("admission and output pressure remain separate for the same component and interval", () => {
  const expected = intervals.flatMap((interval) => [
    { component: "collaboration", queue: "admission", interval },
    { component: "collaboration", queue: "output", interval },
  ]);
  const observations = expected.map((item) => ({
    ...item,
    depth: item.queue === "admission" ? 8 : 9,
    capacity: 10,
    rejections: item.queue === "admission" ? 1 : 0,
  }));
  const result = evaluateSyntheticQueueObservationsV1({
    expected,
    observations,
    recoveryLevel: 0.5,
  });

  assert.equal(result.recovery, "not_recovered");
  assert.deepEqual(
    result.results.map(({ queue, fullCapacity, rejections }) => ({
      queue,
      fullCapacity,
      rejections,
    })),
    [
      { queue: "admission", fullCapacity: false, rejections: 1 },
      { queue: "output", fullCapacity: false, rejections: 0 },
      { queue: "admission", fullCapacity: false, rejections: 1 },
      { queue: "output", fullCapacity: false, rejections: 0 },
    ],
  );
});

test("duplicate, absent, malformed or accessor evidence cannot report recovery", () => {
  const expected = expectedFor();
  const complete = observationsFor(expected, [
    { depth: 0, capacity: 8, rejections: 0 },
    { depth: 0, capacity: 8, rejections: 0 },
  ]);
  const duplicate = [...complete, complete[0]];
  const accessor = { ...complete[0] };
  Object.defineProperty(accessor, "depth", {
    enumerable: true,
    get() {
      throw new Error("must not run");
    },
  });

  assert.equal(
    evaluateSyntheticQueueObservationsV1({
      expected,
      observations: complete.slice(0, 1),
      recoveryLevel: 0,
    }).recovery,
    "unknown",
  );
  assert.equal(
    evaluateSyntheticQueueObservationsV1({ expected, observations: duplicate, recoveryLevel: 0 })
      .recovery,
    "unknown",
  );
  assert.equal(
    evaluateSyntheticQueueObservationsV1({
      expected,
      observations: [accessor, complete[1]],
      recoveryLevel: 0,
    }),
    undefined,
  );
  assert.equal(
    evaluateSyntheticQueueObservationsV1({ expected, observations: complete, recoveryLevel: 1.1 }),
    undefined,
  );
});

test("rejection observations do not claim or infer accepted-operation loss", () => {
  const expected = expectedFor();
  const result = evaluateSyntheticQueueObservationsV1({
    expected,
    observations: observationsFor(expected, [
      { depth: 0, capacity: 8, rejections: 3 },
      { depth: 1, capacity: 8, rejections: 0 },
    ]),
    recoveryLevel: 0.25,
  });

  assert.equal(result.recovery, "not_recovered");
  assert.deepEqual(Object.keys(result), ["recoveryLevel", "recovery", "results"]);
  assert.equal(result.results[0].rejections, 3);
});

test("recovery requires consecutive non-overlapping windows for every component and queue", () => {
  const expected = expectedFor();
  const observations = observationsFor(expected, [
    { depth: 0, capacity: 8, rejections: 0 },
    { depth: 0, capacity: 8, rejections: 0 },
  ]);
  const withSecondStart = (startUtc) =>
    expected.map((item, index) => ({
      ...item,
      interval:
        index === 0
          ? item.interval
          : {
              startUtc,
              endUtc: new Date(Date.parse(startUtc) + 5 * 60 * 1000).toISOString(),
            },
    }));

  assert.equal(
    evaluateSyntheticQueueObservationsV1({
      expected: withSecondStart("2026-12-30T10:10:00.000Z"),
      observations: withSecondStart("2026-12-30T10:10:00.000Z").map((item) => ({
        ...item,
        depth: 0,
        capacity: 8,
        rejections: 0,
      })),
      recoveryLevel: 0,
    }).recovery,
    "not_recovered",
  );
  assert.equal(
    evaluateSyntheticQueueObservationsV1({
      expected: withSecondStart("2026-12-30T10:04:00.000Z"),
      observations: withSecondStart("2026-12-30T10:04:00.000Z").map((item) => ({
        ...item,
        depth: 0,
        capacity: 8,
        rejections: 0,
      })),
      recoveryLevel: 0,
    }).recovery,
    "not_recovered",
  );
  const secondScope = expectedFor("api", "output").map((item, index) => ({
    ...item,
    interval:
      index === 0
        ? item.interval
        : {
            startUtc: "2026-12-30T10:10:00.000Z",
            endUtc: "2026-12-30T10:15:00.000Z",
          },
  }));
  const multipleScopes = [...expected, ...secondScope];
  assert.equal(
    evaluateSyntheticQueueObservationsV1({
      expected: multipleScopes,
      observations: multipleScopes.map((item) => ({
        ...item,
        depth: 0,
        capacity: 8,
        rejections: 0,
      })),
      recoveryLevel: 0,
    }).recovery,
    "not_recovered",
  );
  assert.equal(
    evaluateSyntheticQueueObservationsV1({ expected, observations, recoveryLevel: 0 }).recovery,
    "recovered",
  );
});
