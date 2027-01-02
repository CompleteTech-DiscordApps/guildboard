import { OPERATIONAL_METRICS_V1 } from "../../apps/api/src/operational-metrics.ts";

function ownRecord(value, name) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new TypeError(`${name} must be an object`);
  }
  return value;
}

export function checkedAdd(left, right, context = "aggregate") {
  const sum = left + right;
  if (!Number.isSafeInteger(sum)) throw new RangeError(`unsafe aggregate: ${context}`);
  return sum;
}

const safeAdd = checkedAdd;

function seriesProduct(definition, signal) {
  const dimensions = ownRecord(definition.dimensions, `${signal}.dimensions`);
  let product = 1;
  for (const [label, values] of Object.entries(dimensions)) {
    if (!Array.isArray(values)) throw new TypeError(`${signal}.${label} must be an array`);
    const seen = new Set();
    for (const value of values) {
      if (typeof value !== "string") throw new TypeError(`${signal}.${label} must contain strings`);
      if (seen.has(value)) throw new RangeError(`duplicate dimension value: ${signal}.${label}`);
      seen.add(value);
    }
    product *= values.length;
    if (!Number.isSafeInteger(product)) throw new RangeError(`unsafe series product: ${signal}`);
  }
  return product;
}

function histogramBucketCount(layouts, signal, definition) {
  if (!Object.hasOwn(layouts, signal)) return undefined;
  const buckets = layouts[signal];
  if (
    !Array.isArray(buckets) ||
    buckets.length < 1 ||
    buckets.length > definition.maxFiniteBuckets ||
    buckets.some(
      (value, index) =>
        !Number.isSafeInteger(value) || value < 0 || (index > 0 && value <= buckets[index - 1]),
    )
  ) {
    throw new RangeError(`invalid histogram layout: ${signal}`);
  }
  return buckets.length;
}

export function createSeriesBudgetReport(registry, illustrativeLayouts = {}) {
  ownRecord(registry, "registry");
  ownRecord(illustrativeLayouts, "illustrativeLayouts");
  const rows = [];
  const totals = Object.create(null);
  let logicalSeries = 0;
  let materializedCounters = 0;
  const missingLayouts = [];

  for (const [signal, definition] of Object.entries(registry)) {
    const computedProduct = seriesProduct(definition, signal);
    if (!Number.isSafeInteger(definition.seriesUpperBound) || definition.seriesUpperBound < 0) {
      throw new RangeError(`invalid declared series upper bound: ${signal}`);
    }
    if (computedProduct !== definition.seriesUpperBound) {
      throw new RangeError(`series upper bound mismatch: ${signal}`);
    }
    logicalSeries = safeAdd(logicalSeries, computedProduct, "logical series");
    const row = {
      signal,
      kind: definition.kind,
      logicalSeries: computedProduct,
      declaredSeriesUpperBound: definition.seriesUpperBound,
    };
    if (definition.kind === "histogram") {
      const bucketCount = histogramBucketCount(illustrativeLayouts, signal, definition);
      if (bucketCount === undefined) {
        row.finiteBuckets = null;
        row.cumulativeBucketCounters = null;
        row.totalCounters = null;
        row.materializedCounters = null;
        missingLayouts.push(signal);
      } else {
        const countersPerSeries = safeAdd(bucketCount, 1, `${signal} counters per series`);
        const cumulativeBucketCounters = computedProduct * bucketCount;
        const totalCounters = computedProduct;
        if (!Number.isSafeInteger(cumulativeBucketCounters)) {
          throw new RangeError(`unsafe histogram counters: ${signal}`);
        }
        row.finiteBuckets = bucketCount;
        row.cumulativeBucketCounters = cumulativeBucketCounters;
        row.totalCounters = totalCounters;
        row.materializedCounters = computedProduct * countersPerSeries;
        if (!Number.isSafeInteger(row.materializedCounters)) {
          throw new RangeError(`unsafe histogram counters: ${signal}`);
        }
        materializedCounters = safeAdd(
          materializedCounters,
          row.materializedCounters,
          "materialized counters",
        );
      }
    } else if (definition.kind === "counter" || definition.kind === "gauge") {
      row.materializedCounters = computedProduct;
      materializedCounters = safeAdd(
        materializedCounters,
        computedProduct,
        "materialized counters",
      );
    } else {
      throw new TypeError(`unknown signal kind: ${signal}`);
    }
    totals[definition.kind] = safeAdd(
      totals[definition.kind] ?? 0,
      computedProduct,
      `${definition.kind} logical series`,
    );
    rows.push(row);
  }

  for (const signal of Object.keys(illustrativeLayouts)) {
    if (!Object.hasOwn(registry, signal) || registry[signal].kind !== "histogram") {
      throw new RangeError(`layout is not for a histogram signal: ${signal}`);
    }
  }

  return Object.freeze({
    status: missingLayouts.length === 0 ? "complete" : "incomplete_layouts",
    logicalSeries,
    materializedCounters: missingLayouts.length === 0 ? materializedCounters : null,
    byKind: Object.freeze({
      counter: totals.counter ?? 0,
      gauge: totals.gauge ?? 0,
      histogram: totals.histogram ?? 0,
    }),
    signals: Object.freeze(rows.map((row) => Object.freeze(row))),
    missingLayouts: Object.freeze(missingLayouts),
  });
}

// The example bucket layout is illustrative only and does not approve exporter behavior.
const illustrativeLayouts = Object.freeze({
  operation_latency: Object.freeze([25, 50, 100, 250, 500]),
  board_open_latency: Object.freeze([50, 100, 250, 500, 1000]),
  edit_latency: Object.freeze([10, 25, 50, 100, 250]),
  reconnect_latency: Object.freeze([25, 50, 100, 250, 500]),
  probe_latency: Object.freeze([10, 25, 50, 100, 250]),
});

if (process.argv[1] && new URL(import.meta.url).pathname === process.argv[1]) {
  process.stdout.write(
    `${JSON.stringify(createSeriesBudgetReport(OPERATIONAL_METRICS_V1, illustrativeLayouts), null, 2)}\n`,
  );
}
