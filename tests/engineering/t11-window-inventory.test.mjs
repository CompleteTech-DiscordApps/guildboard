import assert from "node:assert/strict";
import { test } from "node:test";
import { evaluateT11WindowInventoryV1 } from "../../scripts/engineering/t11-window-inventory.mjs";

const interval = (producerRun, start, end, deployment = "deploy-a", profile = "profile-a") => ({
  deployment,
  profile,
  producerRun,
  start,
  end,
});
const confirmation = (row, status = "confirmed") => ({ ...row, status });
const windows = [
  interval("run-a", "2026-12-30T10:00:00.000Z", "2026-12-30T10:05:00.000Z"),
  interval("run-b", "2026-12-30T10:00:00.000Z", "2026-12-30T10:05:00.000Z"),
  interval("run-c", "2026-12-30T10:05:00.000Z", "2026-12-30T10:10:00.000Z"),
];

test("matches exact identity and interval independent of confirmation order", () => {
  const result = evaluateT11WindowInventoryV1(windows, [
    confirmation(windows[1]),
    confirmation(windows[0]),
  ]);
  assert.deepEqual(
    result.windows.map(({ status }) => status),
    ["confirmed", "confirmed", "absent"],
  );
  assert.deepEqual(result.counts, {
    confirmed: 2,
    rejected: 0,
    absent: 1,
    duplicate: 0,
    contradictory: 0,
    unexpected: 0,
  });
  assert.equal(Object.isFrozen(result), true);
  assert.equal(Object.isFrozen(result.windows), true);
});

test("same interval from different producer runs remains independently attributable", () => {
  const result = evaluateT11WindowInventoryV1(windows.slice(0, 2), [confirmation(windows[1])]);
  assert.deepEqual(
    result.windows.map(({ status }) => status),
    ["absent", "confirmed"],
  );
});

test("classifies identical duplicate confirmations and contradictory outcomes", () => {
  const result = evaluateT11WindowInventoryV1(windows, [
    confirmation(windows[0]),
    confirmation(windows[0]),
    confirmation(windows[1]),
    confirmation(windows[1], "rejected"),
    confirmation(windows[2], "rejected"),
  ]);
  assert.deepEqual(
    result.windows.map(({ status }) => status),
    ["duplicate", "contradictory", "rejected"],
  );
  assert.deepEqual(result.counts, {
    confirmed: 0,
    rejected: 1,
    absent: 0,
    duplicate: 1,
    contradictory: 1,
    unexpected: 0,
  });
});

test("a shifted interval with equal duration is unexpected and leaves expected window absent", () => {
  const shifted = interval("run-a", "2026-12-30T10:01:00.000Z", "2026-12-30T10:06:00.000Z");
  const result = evaluateT11WindowInventoryV1([windows[0]], [confirmation(shifted)]);
  assert.equal(result.windows[0].status, "absent");
  assert.equal(result.unexpected.length, 1);
  assert.equal(result.unexpected[0].status, "unexpected");
  assert.equal(result.counts.unexpected, 1);
});

test("scrape success alone is not a handoff confirmation", () => {
  const scrapeOnly = { ...windows[0], scrapeSuccessful: true };
  assert.equal(evaluateT11WindowInventoryV1([windows[0]], [scrapeOnly]), undefined);
  assert.equal(evaluateT11WindowInventoryV1([windows[0]], []).windows[0].status, "absent");
});

test("rejects malformed schedules and confirmations without returning partial coverage", () => {
  const malformedSchedules = [
    null,
    [windows[0], windows[0]],
    [{ ...windows[0], end: windows[0].start }],
    [{ ...windows[0], start: "2026-02-30T10:00:00.000Z" }],
    [{ ...windows[0], extra: "unexpected field" }],
    [Object.create({ ...windows[0] })],
    Array(1),
  ];
  for (const schedule of malformedSchedules)
    assert.equal(evaluateT11WindowInventoryV1(schedule, []), undefined);
  for (const confirmations of [
    [confirmation(windows[0], "maybe")],
    [{ ...confirmation(windows[0]), scrapeSuccessful: true }],
    [Object.defineProperty(confirmation(windows[0]), "status", { get: () => "confirmed" })],
    [new Proxy(confirmation(windows[0]), {})],
    Array(1),
  ])
    assert.equal(evaluateT11WindowInventoryV1([windows[0]], confirmations), undefined);
});

test("accessors in schedule records are rejected without being invoked", () => {
  let called = false;
  const row = { ...windows[0] };
  Object.defineProperty(row, "end", {
    get() {
      called = true;
      return windows[0].end;
    },
  });
  assert.equal(evaluateT11WindowInventoryV1([row], []), undefined);
  assert.equal(called, false);
});

test("rejects proxied containers without invoking their traps", () => {
  let reads = 0;
  const schedule = new Proxy([windows[0]], {
    ownKeys(target) {
      reads++;
      return Reflect.ownKeys(target);
    },
  });
  assert.equal(evaluateT11WindowInventoryV1(schedule, []), undefined);
  assert.equal(reads, 0);
});
