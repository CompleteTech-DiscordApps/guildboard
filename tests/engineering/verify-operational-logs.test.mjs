import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { pathToFileURL } from "node:url";

const output = mkdtempSync(
  path.join(process.env.ENGINEERING_TEST_TMP || os.tmpdir(), "gb-verify-logs-"),
);
after(() => rmSync(output, { recursive: true, force: true }));
writeFileSync(path.join(output, "package.json"), '{"type":"module"}');
const build = spawnSync(
  process.execPath,
  ["node_modules/typescript/lib/tsc.js", "-p", "apps/api/tsconfig.json", "--outDir", output],
  { encoding: "utf8" },
);
assert.equal(build.status, 0, build.stderr + build.stdout);
const { createOperationalLogBoundary } = await import(
  pathToFileURL(path.join(output, "operational-logs.js"))
);

const base = {
  schema_version: 1,
  utc: "2026-12-26T00:00:00Z",
  component: "api",
  event: "journey",
  outcome: "success",
};
const makeScope = (startedAt = 0) => ({ journey: {}, board: {}, session: {}, startedAt });
const unknown = { status: "coverage_unknown" };
const invalid = { status: "invalid_record" };
const config = () => ({
  maxCorrelations: 2,
  correlationTtlMs: 10,
  monotonicNow: () => 0,
  scheduleExpiry: () => () => {},
});

test("accepts every declared category and only failure outcomes as classified errors", () => {
  const logs = createOperationalLogBoundary(config());
  for (const [field, values] of Object.entries({
    component: [
      "activity",
      "api",
      "bot",
      "collaboration",
      "persistence",
      "edge",
      "host",
      "recovery",
      "probe",
    ],
    event: ["journey", "dependency", "admission", "durability", "lifecycle", "backup", "restore"],
    outcome: [
      "success",
      "invalid_input",
      "authorization_denied",
      "dependency_unavailable",
      "saturated",
      "deadline_elapsed",
      "commit_unknown",
      "coverage_unknown",
      "interrupted",
      "integrity_failed",
    ],
  })) {
    for (const value of values) {
      const input = { ...base, [field]: value };
      assert.deepEqual(logs.createRecord(input), { status: "record", record: input });
      assert.equal(
        logs.createClassifiedError(input).status,
        input.outcome === "success" ? "invalid_record" : "record",
      );
    }
    for (const value of ["", "API", null, 1, {}, [values[0]]]) {
      assert.deepEqual(logs.createRecord({ ...base, [field]: value }), invalid);
    }
  }
});

test("rejects invalid configuration and permits the positive safe integer bounds", () => {
  for (const field of ["maxCorrelations", "correlationTtlMs"]) {
    for (const value of [0, -1, 0.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1, "1", null]) {
      assert.throws(
        () => createOperationalLogBoundary({ ...config(), [field]: value }),
        RangeError,
      );
    }
    assert.doesNotThrow(() =>
      createOperationalLogBoundary({ ...config(), [field]: Number.MAX_SAFE_INTEGER }),
    );
  }
  for (const field of ["monotonicNow", "scheduleExpiry"]) {
    assert.throws(() => createOperationalLogBoundary({ ...config(), [field]: null }), RangeError);
  }
});

test("refused malformed scopes and records cannot consume capacity or invoke ports", () => {
  let clocks = 0;
  let schedules = 0;
  const logs = createOperationalLogBoundary({
    ...config(),
    maxCorrelations: 1,
    monotonicNow: () => {
      clocks++;
      return 0;
    },
    scheduleExpiry: () => {
      schedules++;
      return () => {};
    },
  });
  const member = makeScope();
  for (const scope of [
    null,
    [],
    { ...member, startedAt: -1 },
    { ...member, startedAt: NaN },
    { ...member, startedAt: Infinity },
    { ...member, journey: null },
    { ...member, session: () => {} },
    { ...member, extra: 1 },
    { ...member, board: Proxy.revocable({}, {}).proxy },
  ]) {
    // A live proxy is also ineligible as a private reference.
    assert.equal(logs.issueCorrelation(scope), "coverage_unknown");
    assert.deepEqual(logs.createRecord(base, scope), unknown);
  }
  assert.deepEqual(logs.createRecord({ ...base, correlation: "a".repeat(32) }, member), invalid);
  assert.deepEqual(logs.createClassifiedError(base, member), invalid);
  assert.equal(clocks, 0);
  assert.equal(schedules, 0);
  assert.equal(logs.issueCorrelation(member), "available");
  assert.equal(schedules, 1);
});

test("concurrent retries share one token, one slot and one fixed expiry", async () => {
  let now = 2;
  const scheduled = [];
  const logs = createOperationalLogBoundary({
    maxCorrelations: 1,
    correlationTtlMs: 10,
    monotonicNow: () => now,
    scheduleExpiry: (callback, delay) => {
      scheduled.push({ callback, delay });
      return () => {};
    },
  });
  const first = makeScope();
  const results = await Promise.all(
    Array.from({ length: 40 }, async () => {
      await Promise.resolve();
      assert.equal(logs.issueCorrelation({ ...first }), "available");
      return logs.createRecord(base, first).record.correlation;
    }),
  );
  assert.equal(new Set(results).size, 1);
  assert.deepEqual(
    scheduled.map(({ delay }) => delay),
    [8],
  );
  assert.equal(logs.issueCorrelation(makeScope(2)), "coverage_unknown");
  now = 10;
  assert.deepEqual(logs.createRecord(base, first), unknown);
  assert.equal(logs.issueCorrelation(makeScope(10)), "available");
  scheduled[0].callback();
  assert.equal(logs.issueCorrelation(first), "coverage_unknown");
});

test("overflow, future time and invalid clocks fail closed while exact retries retain identity", () => {
  let now = 5;
  const logs = createOperationalLogBoundary({ ...config(), monotonicNow: () => now });
  const future = makeScope(6);
  assert.equal(logs.issueCorrelation(future), "coverage_unknown");
  assert.equal(logs.issueCorrelation({ ...future, board: {} }), "coverage_unknown");
  now = 6;
  assert.equal(logs.issueCorrelation(future), "available");
  for (const bad of [NaN, Infinity, -1, Number.MAX_SAFE_INTEGER + 1]) {
    now = bad;
    assert.deepEqual(logs.createRecord(base, future), unknown);
  }
  now = 6;
  assert.equal(logs.createRecord(base, future).status, "record");
  now = Number.MAX_SAFE_INTEGER;
  assert.equal(logs.issueCorrelation(makeScope(Number.MAX_SAFE_INTEGER)), "coverage_unknown");
});

test("failure to reschedule a long expiry reclaims capacity and cannot revive the journey", () => {
  const maxDelay = 2_147_483_647;
  let now = 0;
  let callback;
  let calls = 0;
  const logs = createOperationalLogBoundary({
    maxCorrelations: 1,
    correlationTtlMs: maxDelay + 10,
    monotonicNow: () => now,
    scheduleExpiry: (expire) => {
      if (++calls === 2) throw new Error("scheduler interrupted");
      callback = expire;
      return () => {};
    },
  });
  const first = makeScope();
  assert.equal(logs.issueCorrelation(first), "available");
  now = maxDelay;
  callback();
  assert.deepEqual(logs.createRecord(base, first), unknown);
  assert.equal(logs.issueCorrelation(first), "coverage_unknown");
  const next = makeScope(now);
  assert.equal(logs.issueCorrelation(next), "available");
  assert.equal(logs.createRecord(base, next).status, "record");
});
