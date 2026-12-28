import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";
import { createSyntheticCapacityPolicyFixtureV1 } from "../../scripts/engineering/t11-synthetic-capacity-policy.mjs";

const recorderUrl = new URL("../../apps/api/src/operational-metric-recorder.ts", import.meta.url);
const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (context.parentURL === recorderUrl.href && specifier === "./operational-metrics.js") {
      return nextResolve("./operational-metrics.ts", context);
    }
    return nextResolve(specifier, context);
  },
});
let createRecorder;
try {
  ({ createOperationalMetricRecorderV1: createRecorder } = await import(recorderUrl.href));
} finally {
  hooks.deregister();
}

const indicators = [
  {
    name: "cpu",
    used: "setCpuUsed",
    capacity: "setCpuAllocatable",
    percent: 60n,
    reason: "cpu_used",
  },
  {
    name: "memory",
    used: "setResidentMemory",
    capacity: "setAllocatableMemory",
    percent: 70n,
    reason: "resident_memory",
  },
  {
    name: "disk",
    used: "setPersistentDiskUsed",
    capacity: "setPersistentDiskUsable",
    percent: 70n,
    reason: "persistent_disk_used",
  },
];

function fill(producers, target, used, capacity) {
  for (const indicator of indicators) {
    assert.equal(producers.host[indicator.used](indicator === target ? used : 1), true);
    assert.equal(producers.host[indicator.capacity](indicator === target ? capacity : 100), true);
  }
  assert.equal(producers.api.recordOperationLatency("success", 100), true);
  assert.equal(producers.collaboration.setAdmissionDepth(1), true);
  assert.equal(producers.collaboration.setAdmissionCapacity(100), true);
  assert.equal(producers.collaboration.setOutputDepth(1), true);
  assert.equal(producers.collaboration.setOutputCapacity(100), true);
  assert.equal(producers.api.setAdmissionDepth(1), true);
  assert.equal(producers.api.setAdmissionCapacity(100), true);
  assert.equal(producers.persistence.setDatabaseHealth(1), true);
}

for (const indicator of indicators) {
  for (const capacity of [101, Number.MAX_SAFE_INTEGER]) {
    test(`${indicator.name} threshold with capacity ${capacity} uses exact integer boundaries`, () => {
      const numerator = BigInt(capacity) * indicator.percent;
      assert.notEqual(numerator % 100n, 0n);
      const first = (numerator + 99n) / 100n;
      const below = first - 1n;
      assert.ok(below * 100n < numerator);
      assert.ok(first * 100n >= numerator);
      for (const [firstCrosses, secondCrosses] of [
        [false, false],
        [true, false],
        [false, true],
        [true, true],
      ]) {
        const contract = createSyntheticCapacityPolicyFixtureV1(
          createRecorder,
          "2024-02-29T12:00:00Z",
          1,
        );
        fill(contract.producers.first, indicator, Number(firstCrosses ? first : below), capacity);
        fill(contract.producers.second, indicator, Number(secondCrosses ? first : below), capacity);
        assert.deepEqual(contract.collector.collect().assessment, {
          status: firstCrosses && secondCrosses ? "capacity_candidate" : "no_candidate",
          breachesByWindow: [
            firstCrosses ? [indicator.reason] : [],
            secondCrosses ? [indicator.reason] : [],
          ],
        });
      }
    });
  }
}

test("last representable five-minute window pair is accepted and the next start is rejected", () => {
  const contract = createSyntheticCapacityPolicyFixtureV1(
    createRecorder,
    "9999-12-31T23:45:00Z",
    1,
  );
  assert.ok(contract);
  fill(contract.producers.first);
  fill(contract.producers.second);
  const result = contract.collector.collect();
  assert.deepEqual(result.assessment, { status: "no_candidate", breachesByWindow: [[], []] });
  assert.deepEqual(
    result.windows.map(({ records }) => [records[0].startUtc, records[0].endUtc]),
    [
      ["9999-12-31T23:45:00.000Z", "9999-12-31T23:50:00.000Z"],
      ["9999-12-31T23:50:00.000Z", "9999-12-31T23:55:00.000Z"],
    ],
  );
  assert.equal(
    createSyntheticCapacityPolicyFixtureV1(createRecorder, "9999-12-31T23:50:00Z", 1),
    undefined,
  );
});
