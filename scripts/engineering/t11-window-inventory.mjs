import { types } from "node:util";

// Offline evaluator for caller-supplied expected windows and separate handoff receipts.
// It does not infer a schedule or treat a scrape as a durable handoff.
const MAX_ROWS = 100_000;
const IDENTIFIER = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const ISO_UTC = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/;
const fields = ["deployment", "profile", "producerRun", "start", "end"];

const isRecord = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value) && !types.isProxy(value);

function ownValue(object, key) {
  const descriptor = Object.getOwnPropertyDescriptor(object, key);
  return descriptor && Object.hasOwn(descriptor, "value") ? descriptor.value : undefined;
}

function isUtcInstant(value) {
  if (typeof value !== "string" || !ISO_UTC.test(value)) return false;
  const epoch = Date.parse(value);
  return Number.isFinite(epoch) && new Date(epoch).toISOString() === value;
}

function validArray(array) {
  if (!Array.isArray(array) || types.isProxy(array) || array.length > MAX_ROWS) return false;
  const keys = Reflect.ownKeys(array);
  if (keys.length !== array.length + 1 || !keys.includes("length")) return false;
  for (let index = 0; index < array.length; index++) {
    const descriptor = Object.getOwnPropertyDescriptor(array, String(index));
    if (!descriptor || !Object.hasOwn(descriptor, "value")) return false;
  }
  return true;
}

function parseRow(row, isConfirmation) {
  if (!isRecord(row)) return;
  const expectedKeys = isConfirmation ? [...fields, "status"] : fields;
  const keys = Reflect.ownKeys(row);
  if (
    keys.length !== expectedKeys.length ||
    keys.some((key) => typeof key !== "string" || !expectedKeys.includes(key))
  )
    return;
  const values = Object.fromEntries(expectedKeys.map((key) => [key, ownValue(row, key)]));
  for (const key of ["deployment", "profile", "producerRun"])
    if (typeof values[key] !== "string" || !IDENTIFIER.test(values[key])) return;
  if (!isUtcInstant(values.start) || !isUtcInstant(values.end) || values.start >= values.end)
    return;
  if (isConfirmation && values.status !== "confirmed" && values.status !== "rejected") return;
  return Object.freeze(values);
}

function keyOf(row) {
  return JSON.stringify(fields.map((field) => row[field]));
}

// Returns undefined for any malformed input before calculating any coverage.
export function evaluateT11WindowInventoryV1(schedule, confirmations) {
  if (!validArray(schedule) || !validArray(confirmations)) return;
  const expected = new Map();
  const parsedSchedule = [];
  for (let index = 0; index < schedule.length; index++) {
    const row = parseRow(ownValue(schedule, index), false);
    if (!row) return;
    const key = keyOf(row);
    if (expected.has(key)) return;
    expected.set(key, row);
    parsedSchedule.push([key, row]);
  }

  const received = new Map();
  for (let index = 0; index < confirmations.length; index++) {
    const row = parseRow(ownValue(confirmations, index), true);
    if (!row) return;
    const key = keyOf(row);
    const entry = received.get(key) ?? { statuses: [], row };
    entry.statuses.push(row.status);
    received.set(key, entry);
  }

  const windows = parsedSchedule.map(([key, row]) => {
    const statuses = received.get(key)?.statuses ?? [];
    const status =
      statuses.length === 0
        ? "absent"
        : new Set(statuses).size > 1
          ? "contradictory"
          : statuses.length > 1
            ? "duplicate"
            : statuses[0] === "confirmed"
              ? "confirmed"
              : "rejected";
    return Object.freeze({ ...row, status, confirmationCount: statuses.length });
  });
  const unexpected = [];
  for (const [key, { statuses, row }] of received) {
    if (expected.has(key)) continue;
    unexpected.push(
      Object.freeze({
        deployment: row.deployment,
        profile: row.profile,
        producerRun: row.producerRun,
        start: row.start,
        end: row.end,
        status: "unexpected",
        confirmationCount: statuses.length,
      }),
    );
  }
  const counts = Object.fromEntries(
    ["confirmed", "rejected", "absent", "duplicate", "contradictory"].map((status) => [
      status,
      windows.filter((window) => window.status === status).length,
    ]),
  );
  counts.unexpected = unexpected.reduce((total, row) => total + row.confirmationCount, 0);
  return Object.freeze({
    scope: "synthetic",
    windows: Object.freeze(windows),
    unexpected: Object.freeze(unexpected),
    counts: Object.freeze(counts),
  });
}
