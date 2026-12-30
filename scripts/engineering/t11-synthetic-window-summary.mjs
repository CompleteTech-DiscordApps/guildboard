import { types } from "node:util";

const count = (value) => Number.isSafeInteger(value) && value >= 0;
const isRecord = (value) => value !== null && typeof value === "object" && !types.isProxy(value);

function ownData(value, key) {
  const descriptor = Object.getOwnPropertyDescriptor(value, key);
  return descriptor && Object.hasOwn(descriptor, "value") ? descriptor.value : undefined;
}

function timestamp(value) {
  if (typeof value !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(value)) return;
  const time = Date.parse(value);
  const canonical = value.length === 20 ? value.replace("Z", ".000Z") : value;
  return Number.isFinite(time) && new Date(time).toISOString() === canonical ? time : undefined;
}

const keyFor = (record) => JSON.stringify([record.signal, record.kind, record.unit, record.dimensions]);
const safeAdd = (left, right) => count(left + right) ? left + right : undefined;
function safeList(value) {
  if (types.isProxy(value) || !Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype) return;
  const length = value.length;
  if (!Number.isSafeInteger(length) || length > 32 || Reflect.ownKeys(value).length !== length + 1) return;
  const result = [];
  for (let index = 0; index < length; index += 1) {
    const descriptor = Object.getOwnPropertyDescriptor(value, String(index));
    if (!descriptor || !Object.hasOwn(descriptor, "value") || !descriptor.enumerable) return;
    result.push(descriptor.value);
  }
  return result;
}

// Combine local recorder snapshots for one caller-named synthetic profile.
export function summarizeSyntheticMetricWindowsV1(profileId, windows) {
  if (typeof profileId !== "string" || profileId.length === 0 || types.isProxy(windows) || !Array.isArray(windows) || windows.length === 0) return;
  const ordered = [];
  for (let index = 0; index < windows.length; index += 1) {
    const window = ownData(windows, index);
    if (!isRecord(window)) return;
    const id = ownData(window, "profileId");
    const startUtc = ownData(window, "startUtc");
    const endUtc = ownData(window, "endUtc");
    const records = ownData(window, "records");
    const accounting = ownData(window, "accounting");
    const start = timestamp(startUtc);
    const end = timestamp(endUtc);
    if (id !== profileId || start === undefined || end === undefined || start >= end || types.isProxy(records) || !Array.isArray(records) || !isRecord(accounting)) return;
    ordered.push({ startUtc, endUtc, start, end, records, accounting });
  }
  const issues = [];
  const gaps = [];
  for (let index = 0; index < ordered.length; index += 1) {
    const current = ordered[index];
    if (ownData(current.accounting, "lossDetected") !== false || ownData(current.accounting, "accountingSaturated") !== false || ownData(current.accounting, "coverage") !== "unknown") issues.push("accounting_loss");
    if (index > 0) {
      const prior = ordered[index - 1];
      if (current.start > prior.end) {
        gaps.push(Object.freeze({ startUtc: prior.endUtc, endUtc: current.startUtc }));
        issues.push("interval_gap");
      } else if (current.start < prior.end) return;
    }
  }

  const seriesByWindow = [];
  for (const item of ordered) {
    const map = new Map();
    for (let index = 0; index < item.records.length; index += 1) {
      const record = ownData(item.records, index);
      if (!isRecord(record)) return;
      const recordStart = ownData(record, "startUtc");
      const recordEnd = ownData(record, "endUtc");
      if (ownData(record, "version") !== 1 || recordStart !== item.startUtc || recordEnd !== item.endUtc) { issues.push("record_interval_mismatch"); continue; }
      const signal = ownData(record, "signal");
      const kind = ownData(record, "kind");
      const unit = ownData(record, "unit");
      const rawDimensions = ownData(record, "dimensions");
      if (typeof signal !== "string" || !["counter", "gauge", "histogram"].includes(kind) || typeof unit !== "string" || !isRecord(rawDimensions)) return;
      const dimensions = {};
      for (const key of Object.keys(rawDimensions).sort()) {
        const value = ownData(rawDimensions, key);
        if (typeof value !== "string") return;
        dimensions[key] = value;
      }
      const normalized = { signal, kind, unit, dimensions: Object.freeze(dimensions), source: record };
      const key = keyFor(normalized);
      if (map.has(key)) return;
      map.set(key, normalized);
    }
    seriesByWindow.push(map);
  }

  const keys = new Set(seriesByWindow.flatMap((map) => [...map.keys()]));
  const results = [];
  for (const key of keys) {
    const indexedEntries = seriesByWindow.map((map, index) => ({ entry: map.get(key), index })).filter(({ entry }) => entry);
    const entries = indexedEntries.map(({ entry }) => entry);
    const first = entries[0];
    if (first.kind === "gauge") {
      const observations = indexedEntries.map(({ entry, index }) => {
        const value = ownData(entry.source, "value");
        if (!count(value)) issues.push("invalid_value");
        return Object.freeze({ startUtc: ordered[index].startUtc, endUtc: ordered[index].endUtc, value });
      });
      results.push(Object.freeze({ version: 1, startUtc: ordered[0].startUtc, endUtc: ordered.at(-1).endUtc, signal: first.signal, kind: first.kind, unit: first.unit, dimensions: first.dimensions, observations: Object.freeze(observations) }));
      continue;
    }
    if (first.kind === "counter") {
      let value = 0;
      for (const entry of entries) {
        const current = ownData(entry.source, "value");
        const total = count(current) ? safeAdd(value, current) : undefined;
        if (total === undefined) issues.push("overflow_or_invalid_value");
        else value = total;
      }
      results.push(Object.freeze({ version: 1, startUtc: ordered[0].startUtc, endUtc: ordered.at(-1).endUtc, signal: first.signal, kind: first.kind, unit: first.unit, dimensions: first.dimensions, value }));
      continue;
    }
    const buckets = safeList(ownData(entries[0].source, "buckets"));
    if (!buckets || buckets.length === 0 || !buckets.every(count) || buckets.some((bound, index) => index > 0 && bound <= buckets[index - 1])) { issues.push("invalid_bucket_layout"); continue; }
    let counts = buckets.map(() => 0);
    let total = 0;
    for (const entry of entries) {
      const otherBuckets = safeList(ownData(entry.source, "buckets"));
      const otherCounts = safeList(ownData(entry.source, "counts"));
      const otherTotal = ownData(entry.source, "total");
      if (!otherBuckets || otherBuckets.length !== buckets.length || otherBuckets.some((bound, i) => bound !== buckets[i]) || !otherCounts || otherCounts.length !== counts.length || !count(otherTotal)) {
        issues.push("histogram_layout_mismatch");
        continue;
      }
      if (!otherCounts.every(count) || otherCounts.some((value, index) => index > 0 && value < otherCounts[index - 1]) || otherCounts.some((value) => value > otherTotal)) {
        issues.push("invalid_histogram_counts");
        continue;
      }
      const nextCounts = counts.map((value, i) => safeAdd(value, otherCounts[i]));
      const nextTotal = safeAdd(total, otherTotal);
      if (nextCounts.some((value) => value === undefined) || nextTotal === undefined) issues.push("overflow_or_invalid_value");
      else { counts = nextCounts; total = nextTotal; }
    }
    results.push(Object.freeze({ version: 1, startUtc: ordered[0].startUtc, endUtc: ordered.at(-1).endUtc, signal: first.signal, kind: first.kind, unit: first.unit, dimensions: first.dimensions, buckets: Object.freeze([...buckets]), counts: Object.freeze(counts), total }));
  }
  const uniqueIssues = Object.freeze([...new Set(issues)]);
  return Object.freeze({ scope: "synthetic", profileId, startUtc: ordered[0].startUtc, endUtc: ordered.at(-1).endUtc, coverage: uniqueIssues.length === 0 ? "complete" : "incomplete", records: Object.freeze(results), gaps: Object.freeze(gaps), issues: uniqueIssues });
}
