import { createSyntheticOperationalMetricsV1 } from "./t11-synthetic-operational-metrics.mjs";

const WINDOW_MS = 5 * 60 * 1000;
const count = (value) => Number.isSafeInteger(value) && value >= 0;

function assess(snapshot, minimumLatencySamples) {
  if (
    snapshot.accounting?.lossDetected !== false ||
    snapshot.accounting?.accountingSaturated !== false ||
    !Array.isArray(snapshot.records)
  )
    return null;

  const thresholds = snapshot.thresholds;
  if (!thresholds || thresholds.status !== "illustrative") return null;
  const find = (signal, dimension, value) => {
    const matches = snapshot.records.filter(
      (record) => record.signal === signal && record.dimensions?.[dimension] === value,
    );
    return matches.length === 1 ? matches[0] : undefined;
  };
  const gauges = [
    ["cpu_used", "cpu_allocatable", "cpuUsedPercent", "cpu_used"],
    ["resident_memory", "allocatable_memory", "residentMemoryPercent", "resident_memory"],
    [
      "persistent_disk_used",
      "persistent_disk_usable",
      "persistentDiskUsedPercent",
      "persistent_disk_used",
    ],
  ];
  const reasons = [];
  const latency = find("operation_latency", "outcome", "success");
  const p95 = thresholds.durableReceiptP95Ms;
  const p99 = thresholds.durableReceiptP99Ms;
  if (
    !count(p95) ||
    !count(p99) ||
    p95 >= p99 ||
    latency?.kind !== "histogram" ||
    !Array.isArray(latency.buckets) ||
    latency.buckets.length !== 2 ||
    latency.buckets[0] !== p95 ||
    latency.buckets[1] !== p99 ||
    !Array.isArray(latency.counts) ||
    latency.counts.length !== 2 ||
    !count(latency.total) ||
    latency.total < minimumLatencySamples ||
    !latency.counts.every(count) ||
    latency.counts[0] > latency.counts[1] ||
    latency.counts[1] > latency.total
  )
    return null;
  if (BigInt(latency.counts[0]) * 100n < BigInt(latency.total) * 95n)
    reasons.push("durable_receipt_p95");
  if (BigInt(latency.counts[1]) * 100n < BigInt(latency.total) * 99n)
    reasons.push("durable_receipt_p99");

  for (const [usedName, capacityName, thresholdName, reason] of gauges) {
    const used = find(usedName, "component", "host");
    const capacity = find(capacityName, "component", "host");
    const threshold = thresholds[thresholdName];
    if (
      used?.kind !== "gauge" ||
      capacity?.kind !== "gauge" ||
      !count(used.value) ||
      !count(capacity.value) ||
      capacity.value === 0 ||
      !count(threshold) ||
      threshold > 100
    )
      return null;
    if (BigInt(used.value) * 100n >= BigInt(capacity.value) * BigInt(threshold))
      reasons.push(reason);
  }
  return Object.freeze(reasons);
}

// Compose nominal windows with the trusted synchronous v1 recorder.
export function createSyntheticCapacityPolicyFixtureV1(
  createRecorder,
  startUtc,
  minimumLatencySamples,
) {
  if (
    typeof createRecorder !== "function" ||
    !Number.isSafeInteger(minimumLatencySamples) ||
    minimumLatencySamples <= 0 ||
    typeof startUtc !== "string" ||
    !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(startUtc)
  )
    return;
  const start = Date.parse(startUtc);
  if (!Number.isFinite(start) || start % WINDOW_MS !== 0) return;
  const canonical = startUtc.length === 20 ? startUtc.replace("Z", ".000Z") : startUtc;
  if (new Date(start).toISOString() !== canonical) return;
  const middleDate = new Date(start + WINDOW_MS);
  const endDate = new Date(start + 2 * WINDOW_MS);
  // The v1 record format uses four-digit years.
  if (!Number.isFinite(endDate.getTime()) || endDate.getUTCFullYear() > 9999) return;
  const middle = middleDate.toISOString();
  const end = endDate.toISOString();
  const first = createSyntheticOperationalMetricsV1(createRecorder, canonical, middle);
  if (!first) return;
  let second;
  try {
    second = createSyntheticOperationalMetricsV1(createRecorder, middle, end);
  } catch (error) {
    first.collector.cancel();
    throw error;
  }
  if (!second) {
    first.collector.cancel();
    return;
  }
  let collectors = [first.collector, second.collector];
  const producers = Object.freeze({ first: first.producers, second: second.producers });
  const collector = Object.freeze({
    collect() {
      const current = collectors;
      collectors = undefined;
      if (!current) return;
      let firstSnapshot;
      try {
        firstSnapshot = current[0].collect();
      } catch (error) {
        current[1].cancel();
        throw error;
      }
      const secondSnapshot = current[1].collect();
      const windows = Object.freeze([firstSnapshot, secondSnapshot]);
      const breachesByWindow = Object.freeze(
        windows.map((window) => assess(window, minimumLatencySamples)),
      );
      const status = breachesByWindow.some((breaches) => breaches === null)
        ? "insufficient_evidence"
        : breachesByWindow[0].some((reason) => breachesByWindow[1].includes(reason))
          ? "capacity_candidate"
          : "no_candidate";
      return Object.freeze({
        scope: "synthetic",
        coverage: "unknown",
        windows,
        assessment: Object.freeze({ status, breachesByWindow }),
      });
    },
    cancel() {
      const current = collectors;
      collectors = undefined;
      if (!current) return false;
      current[0].cancel();
      current[1].cancel();
      return true;
    },
  });
  return Object.freeze({ producers, collector });
}
