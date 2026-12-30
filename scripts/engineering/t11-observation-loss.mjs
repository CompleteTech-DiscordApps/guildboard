import { types } from "node:util";

const LIMIT = 4096;
const COMPONENTS = new Set([
  "activity",
  "api",
  "bot",
  "collaboration",
  "persistence",
  "edge",
  "host",
  "recovery",
  "probe",
]);
const OUTCOMES = new Set(["admitted", "sampled", "rejected"]);
const ID = /^[a-f0-9]{32}$/;
const UTC = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/;

function record(value, keys) {
  if (value === null || typeof value !== "object" || types.isProxy(value) || Array.isArray(value))
    return false;
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) return false;
  const own = Reflect.ownKeys(value);
  return (
    own.every((key) => typeof key === "string" && keys.includes(key)) &&
    keys.every((key) => {
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      return !descriptor || Object.hasOwn(descriptor, "value");
    })
  );
}

function safeCount(value) {
  return Number.isSafeInteger(value) && value >= 0 && value <= LIMIT;
}

function arrayValues(value) {
  if (
    types.isProxy(value) ||
    !Array.isArray(value) ||
    Object.getPrototypeOf(value) !== Array.prototype ||
    Object.hasOwn(value, Symbol.iterator) ||
    value.length > LIMIT
  )
    return null;
  const values = [];
  for (let i = 0; i < value.length; i++) {
    const descriptor = Object.getOwnPropertyDescriptor(value, String(i));
    if (!descriptor || !Object.hasOwn(descriptor, "value")) return null;
    values.push(descriptor.value);
  }
  return values;
}

function validWindow(startUtc, endUtc) {
  if (typeof startUtc !== "string" || typeof endUtc !== "string") return false;
  if (!UTC.test(startUtc) || !UTC.test(endUtc)) return false;
  const start = Date.parse(startUtc);
  const end = Date.parse(endUtc);
  const canonical = (value) => (value.length === 20 ? value.replace("Z", ".000Z") : value);
  return (
    Number.isFinite(start) &&
    Number.isFinite(end) &&
    new Date(start).toISOString() === canonical(startUtc) &&
    new Date(end).toISOString() === canonical(endUtc) &&
    start < end
  );
}

const result = (reasons, counts) =>
  Object.freeze({
    coverage: reasons.length ? "unknown" : "complete",
    reasons: Object.freeze([...new Set(reasons)].sort()),
    counts: Object.freeze(counts),
  });

/** Reconcile a closed synthetic interval without returning observation identities. */
function reconcile(input) {
  const reasons = [];
  const empty = { expected: 0, admitted: 0, sampled: 0, rejected: 0, delivered: 0 };
  if (
    !record(input, ["startUtc", "endUtc", "expected", "accounting", "deliveries"]) ||
    !validWindow(input.startUtc, input.endUtc) ||
    !record(input.accounting, [...COMPONENTS])
  ) {
    return result(["invalid_input"], empty);
  }
  const expectedItems = arrayValues(input.expected);
  const deliveryItems = arrayValues(input.deliveries);
  if (!expectedItems || !deliveryItems) return result(["invalid_input"], empty);

  const totals = {
    expected: expectedItems.length,
    admitted: 0,
    sampled: 0,
    rejected: 0,
    delivered: 0,
  };
  const expectedById = new Map();
  const byComponent = new Map();
  const addExpected = (component, outcome) => {
    let counts = byComponent.get(component);
    if (!counts) {
      counts = { admitted: 0, sampled: 0, rejected: 0 };
      byComponent.set(component, counts);
    }
    counts[outcome]++;
    totals[outcome]++;
  };

  for (const item of expectedItems) {
    if (
      !record(item, ["id", "component", "outcome", "safety"]) ||
      typeof item.id !== "string" ||
      !ID.test(item.id) ||
      !COMPONENTS.has(item.component) ||
      !OUTCOMES.has(item.outcome) ||
      typeof item.safety !== "boolean"
    ) {
      reasons.push("invalid_input");
      continue;
    }
    if (expectedById.has(item.id)) reasons.push("duplicate_expected");
    else expectedById.set(item.id, item);
    if (item.safety && item.outcome === "sampled") reasons.push("safety_sampling");
    if (item.outcome === "rejected") reasons.push("rejected_observation");
    addExpected(item.component, item.outcome);
  }

  const seen = new Set();
  const deliveredByComponent = new Map();
  for (const delivery of deliveryItems) {
    if (
      !record(delivery, ["id", "component"]) ||
      typeof delivery.id !== "string" ||
      !ID.test(delivery.id) ||
      !COMPONENTS.has(delivery.component)
    ) {
      reasons.push("invalid_input");
      continue;
    }
    totals.delivered++;
    deliveredByComponent.set(
      delivery.component,
      (deliveredByComponent.get(delivery.component) ?? 0) + 1,
    );
    if (seen.has(delivery.id)) reasons.push("duplicate_delivery");
    seen.add(delivery.id);
    const expected = expectedById.get(delivery.id);
    if (!expected || expected.component !== delivery.component || expected.outcome !== "admitted") {
      reasons.push("unexpected_delivery");
    }
  }

  for (const item of expectedById.values()) {
    if (item.outcome === "admitted" && !seen.has(item.id)) reasons.push("missing_delivery");
  }

  const allComponents = new Set([...byComponent.keys(), ...Reflect.ownKeys(input.accounting)]);
  for (const component of allComponents) {
    const actual = input.accounting[component];
    const expected = byComponent.get(component) ?? { admitted: 0, sampled: 0, rejected: 0 };
    if (
      !record(actual, [
        "admitted",
        "sampled",
        "rejected",
        "delivered",
        "saturated",
        "deliveryUnknown",
      ]) ||
      ![actual.admitted, actual.sampled, actual.rejected, actual.delivered, actual.saturated].every(
        safeCount,
      ) ||
      typeof actual.deliveryUnknown !== "boolean"
    ) {
      reasons.push("invalid_counter");
      continue;
    }
    if (
      actual.admitted !== expected.admitted ||
      actual.sampled !== expected.sampled ||
      actual.rejected !== expected.rejected ||
      actual.delivered !== (deliveredByComponent.get(component) ?? 0)
    ) {
      reasons.push("counter_mismatch");
    }
    if (actual.saturated > 0) reasons.push("saturation");
    if (actual.deliveryUnknown) reasons.push("unknown_delivery");
  }

  return result(reasons, totals);
}

export function reconcileT11ObservationLossV1(input) {
  try {
    return reconcile(input);
  } catch {
    return result(["invalid_input"], {
      expected: 0,
      admitted: 0,
      sampled: 0,
      rejected: 0,
      delivered: 0,
    });
  }
}
