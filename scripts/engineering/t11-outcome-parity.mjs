import { types } from "node:util";
import {
  OPERATIONAL_METRICS_V1,
  createOperationalMetricParserV1,
} from "../../apps/api/src/operational-metrics.ts";

const PAIRS = Object.freeze([
  Object.freeze(["board_open_outcome", "board_open_latency"]),
  Object.freeze(["edit_outcome", "edit_latency"]),
  Object.freeze(["reconnect_outcome", "reconnect_latency"]),
  Object.freeze(["probe_outcome", "probe_latency"]),
]);

const isRecord = (value) => value !== null && typeof value === "object" && !types.isProxy(value);

function ownData(object, key) {
  const descriptor = Object.getOwnPropertyDescriptor(object, key);
  return descriptor && Object.hasOwn(descriptor, "value") ? descriptor.value : undefined;
}

function ownArray(value) {
  if (
    types.isProxy(value) ||
    !Array.isArray(value) ||
    Object.getPrototypeOf(value) !== Array.prototype
  )
    return;
  const result = [];
  for (let index = 0; index < value.length; index += 1) {
    const item = ownData(value, index);
    if (item === undefined && !Object.hasOwn(value, index)) return;
    result.push(item);
  }
  return result;
}

function tuple(signal, dimensions) {
  return JSON.stringify([
    signal,
    Object.keys(dimensions)
      .sort()
      .map((key) => [key, dimensions[key]]),
  ]);
}

function validAccounting(accounting) {
  const coverage = ownData(accounting, "coverage");
  const lossDetected = ownData(accounting, "lossDetected");
  const reportedMissing = ownData(accounting, "reportedMissing");
  const accountingSaturated = ownData(accounting, "accountingSaturated");
  return (
    (coverage === "complete" || coverage === "unknown") &&
    typeof lossDetected === "boolean" &&
    Number.isSafeInteger(reportedMissing) &&
    reportedMissing >= 0 &&
    typeof accountingSaturated === "boolean"
  );
}

// Snapshots contain recorder records and accounting; empty ones also need their
// interval boundaries. timingRequired lists the outcome tuples that need timing.
export function evaluateOutcomeParityV1(snapshots, timingRequired) {
  const windows = ownArray(snapshots);
  const required = ownArray(timingRequired);
  if (!windows || !required || windows.length === 0) return;

  const normalizedRequired = new Set();
  for (const item of required) {
    if (!isRecord(item)) return;
    const signal = ownData(item, "outcomeSignal");
    const dimensions = ownData(item, "dimensions");
    if (!PAIRS.some(([outcome]) => outcome === signal) || !isRecord(dimensions)) return;
    const definition = OPERATIONAL_METRICS_V1[signal];
    const sample = createOperationalMetricParserV1();
    const labelsOnly = sample({
      version: 1,
      startUtc: "2024-01-01T00:00:00Z",
      endUtc: "2024-01-01T00:01:00Z",
      signal,
      kind: "counter",
      unit: definition.unit,
      dimensions,
      value: 0,
    });
    if (!labelsOnly || normalizedRequired.has(tuple(signal, labelsOnly.dimensions))) return;
    normalizedRequired.add(tuple(signal, labelsOnly.dimensions));
  }

  const result = { intervals: [] };
  for (const snapshot of windows) {
    if (!isRecord(snapshot)) return;
    const inputRecords = ownArray(ownData(snapshot, "records"));
    const accounting = ownData(snapshot, "accounting");
    if (!inputRecords || !isRecord(accounting) || !validAccounting(accounting)) return;
    const layouts = {};
    for (const record of inputRecords) {
      if (!isRecord(record)) return;
      const signal = ownData(record, "signal");
      if (OPERATIONAL_METRICS_V1[signal]?.kind !== "histogram") continue;
      const buckets = ownData(record, "buckets");
      if (!layouts[signal]) layouts[signal] = buckets;
      else if (JSON.stringify(layouts[signal]) !== JSON.stringify(buckets)) return;
    }
    const parse = createOperationalMetricParserV1(layouts);
    if (!parse) return;
    const records = [];
    const seen = new Set();
    let startUtc;
    let endUtc;
    for (const input of inputRecords) {
      const record = parse(input);
      if (!record) return;
      if (startUtc === undefined) [startUtc, endUtc] = [record.startUtc, record.endUtc];
      if (record.startUtc !== startUtc || record.endUtc !== endUtc) return;
      const key = tuple(record.signal, record.dimensions);
      if (seen.has(key)) return;
      seen.add(key);
      records.push(record);
    }
    if (startUtc === undefined) {
      startUtc = ownData(snapshot, "startUtc");
      endUtc = ownData(snapshot, "endUtc");
      const boundary = parse({
        version: 1,
        startUtc,
        endUtc,
        signal: "active_sockets",
        kind: "gauge",
        unit: "items",
        dimensions: { component: "collaboration" },
        value: 0,
      });
      if (!boundary) return;
      startUtc = boundary.startUtc;
      endUtc = boundary.endUtc;
    }

    const byKey = new Map(
      records.map((record) => [tuple(record.signal, record.dimensions), record]),
    );
    const missingTimings = [];
    const excessObservations = [];
    const unpairedSeries = [];
    for (const [outcomeSignal, latencySignal] of PAIRS) {
      const outcomeRows = records.filter((record) => record.signal === outcomeSignal);
      const latencyRows = records.filter((record) => record.signal === latencySignal);
      for (const outcome of outcomeRows) {
        const latencyKey = tuple(latencySignal, outcome.dimensions);
        const latency = byKey.get(latencyKey);
        if (!latency) {
          unpairedSeries.push({
            signal: outcomeSignal,
            dimensions: outcome.dimensions,
            counterpart: latencySignal,
          });
          if (
            normalizedRequired.has(tuple(outcomeSignal, outcome.dimensions)) &&
            outcome.value > 0
          ) {
            missingTimings.push({
              signal: outcomeSignal,
              dimensions: outcome.dimensions,
              count: outcome.value,
            });
          }
          continue;
        }
        if (
          latency.total < outcome.value &&
          normalizedRequired.has(tuple(outcomeSignal, outcome.dimensions))
        ) {
          missingTimings.push({
            signal: outcomeSignal,
            dimensions: outcome.dimensions,
            count: outcome.value - latency.total,
          });
        }
        if (latency.total > outcome.value) {
          excessObservations.push({
            signal: latencySignal,
            dimensions: latency.dimensions,
            count: latency.total - outcome.value,
          });
        }
      }
      for (const latency of latencyRows) {
        const outcomeKey = tuple(outcomeSignal, latency.dimensions);
        if (!byKey.has(outcomeKey)) {
          unpairedSeries.push({
            signal: latencySignal,
            dimensions: latency.dimensions,
            counterpart: outcomeSignal,
          });
          if (latency.total > 0)
            excessObservations.push({
              signal: latencySignal,
              dimensions: latency.dimensions,
              count: latency.total,
            });
        }
      }
    }
    const coverage = ownData(accounting, "coverage");
    const lossDetected = ownData(accounting, "lossDetected");
    const reportedMissing = ownData(accounting, "reportedMissing");
    const accountingSaturated = ownData(accounting, "accountingSaturated");
    const incompleteCoverage = {
      coverage,
      lossDetected,
      reportedMissing,
      accountingSaturated,
      incomplete:
        coverage !== "complete" || lossDetected || reportedMissing > 0 || accountingSaturated,
    };
    result.intervals.push({
      startUtc,
      endUtc,
      missingTimings,
      excessObservations,
      unpairedSeries,
      incompleteCoverage,
    });
  }
  return Object.freeze({
    intervals: Object.freeze(
      result.intervals.map((interval) =>
        Object.freeze({
          ...interval,
          missingTimings: Object.freeze(interval.missingTimings),
          excessObservations: Object.freeze(interval.excessObservations),
          unpairedSeries: Object.freeze(interval.unpairedSeries),
          incompleteCoverage: Object.freeze(interval.incompleteCoverage),
        }),
      ),
    ),
  });
}
