import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { pathToFileURL } from "node:url";

const output = mkdtempSync(path.join(process.env.ENGINEERING_TEST_TMP || os.tmpdir(), "gb-correlation-slots-"));
after(() => rmSync(output, { recursive: true, force: true }));
writeFileSync(path.join(output, "package.json"), '{"type":"module"}');
const build = spawnSync(
  process.execPath,
  [
    "node_modules/typescript/lib/tsc.js",
    "apps/api/src/operational-logs.ts",
    "--target",
    "ES2022",
    "--module",
    "ESNext",
    "--moduleResolution",
    "Bundler",
    "--types",
    "node",
    "--strict",
    "--skipLibCheck",
    "--outDir",
    output,
  ],
  { encoding: "utf8" },
);
assert.equal(build.status, 0, build.stderr + build.stdout);
const moduleUrl = pathToFileURL(path.join(output, "operational-logs.js"));
const { createOperationalLogBoundary } = await import(moduleUrl);

const sample = Object.freeze({
  schema_version: 1,
  utc: "2026-12-30T12:00:00Z",
  component: "api",
  event: "journey",
  outcome: "success",
});
const unknown = { status: "coverage_unknown" };

function scope(board, session, startedAt, journey = {}) {
  return { journey, board, session, startedAt };
}

function fixture({ capacity = 2, ttl = 10, cancelThrows = new Set() } = {}) {
  let now = 100;
  let timerId = 0;
  const timers = new Map();
  const scheduler = (expire, delay) => {
    const id = ++timerId;
    const timer = { id, expire, delay, canceled: false };
    timers.set(id, timer);
    return () => {
      if (cancelThrows.has(id)) throw new Error("synthetic cancellation failure");
      timer.canceled = true;
    };
  };
  const logs = createOperationalLogBoundary({
    maxCorrelations: capacity,
    correlationTtlMs: ttl,
    monotonicNow: () => now,
    scheduleExpiry: scheduler,
  });
  return {
    logs,
    timers,
    setTime(value) {
      now = value;
    },
    issue(member) {
      assert.equal(logs.issueCorrelation(member), "available");
      return logs.createRecord(sample, member).record.correlation;
    },
    dispatch(id) {
      const timer = timers.get(id);
      assert.ok(timer, `expected synthetic timer ${id}`);
      timer.expire();
    },
  };
}

test("late canceled timers cannot evict replacement scopes across repeated slot reuse", () => {
  const { logs, timers, setTime, issue, dispatch } = fixture({ capacity: 2, ttl: 10 });
  const firstA = scope({}, {}, 100);
  const firstB = scope({}, {}, 100);
  const firstADeadline = 110;
  const firstBDeadline = 110;
  const tokenA = issue(firstA);
  const tokenB = issue(firstB);
  const oldTimerA = 1;
  const oldTimerB = 2;
  assert.equal(timers.get(oldTimerA).delay, firstADeadline - 100);
  assert.equal(timers.get(oldTimerB).delay, firstBDeadline - 100);

  setTime(104);
  assert.equal(logs.issueCorrelation(firstA), "available");
  assert.equal(logs.createRecord(sample, firstA).record.correlation, tokenA);
  assert.equal(logs.issueCorrelation(firstB), "available");
  assert.equal(logs.createRecord(sample, firstB).record.correlation, tokenB);
  assert.equal(timers.size, 2, "live retries do not schedule replacement deadlines");
  assert.deepEqual(logs.createRecord(sample, scope({}, {}, 104)), unknown, "capacity stays full");

  const replacements = [];
  for (let cycle = 0; cycle < 3; cycle++) {
    const expired = cycle === 0 ? [firstA, firstB] : replacements.slice(-2);
    const oldTokens = expired.map((member) => logs.createRecord(sample, member).record.correlation);
    const oldTimerIds = [...timers.keys()].slice(-expired.length);
    const boundary = expired[0].startedAt + 10;
    setTime(boundary);

    const nextA = scope({}, {}, boundary);
    const nextB = scope({}, {}, boundary);
    const nextTokenA = issue(nextA);
    const nextTokenB = issue(nextB);
    assert.notEqual(nextTokenA, oldTokens[0]);
    assert.notEqual(nextTokenB, oldTokens[oldTokens.length - 1]);
    assert.equal(logs.createRecord(sample, scope({}, {}, boundary)).status, "coverage_unknown");
    assert.equal(logs.createRecord(sample, nextA).record.correlation, nextTokenA);
    assert.equal(logs.createRecord(sample, nextB).record.correlation, nextTokenB);

    for (const id of oldTimerIds) dispatch(id);
    assert.equal(logs.createRecord(sample, nextA).record.correlation, nextTokenA);
    assert.equal(logs.createRecord(sample, nextB).record.correlation, nextTokenB);
    assert.deepEqual(logs.createRecord(sample, expired[0]), unknown, "expired identity stays expired");
    assert.equal(logs.createRecord(sample, scope({}, {}, boundary)).status, "coverage_unknown");
    replacements.push(nextA, nextB);

    setTime(boundary + 1);
    assert.equal(logs.issueCorrelation(nextA), "available");
    assert.equal(logs.issueCorrelation(nextB), "available");
    assert.equal(logs.createRecord(sample, nextA).record.correlation, nextTokenA);
    assert.equal(logs.createRecord(sample, nextB).record.correlation, nextTokenB);
    assert.equal(timers.size, 2 + (cycle + 1) * 2, "each cycle adds only its two replacement timers");
  }
});

test("failed timer cancellation leaves capacity reusable and late callbacks inert", () => {
  const { logs, timers, setTime, issue, dispatch } = fixture({ capacity: 1, ttl: 10, cancelThrows: new Set([1]) });
  const expired = scope({}, {}, 100);
  const expiredToken = issue(expired);
  setTime(110);
  const replacement = scope({}, {}, 110);
  const replacementToken = issue(replacement);
  assert.notEqual(replacementToken, expiredToken);
  assert.deepEqual(logs.createRecord(sample, expired), unknown);
  assert.equal(logs.issueCorrelation(scope({}, {}, 110)), "coverage_unknown", "replacement fills the only slot");

  dispatch(1);
  assert.equal(logs.createRecord(sample, replacement).record.correlation, replacementToken);
  assert.deepEqual(logs.createRecord(sample, expired), unknown);

  setTime(120);
  const next = scope({}, {}, 120);
  const nextToken = issue(next);
  assert.notEqual(nextToken, replacementToken);
  dispatch(2);
  assert.equal(logs.createRecord(sample, next).record.correlation, nextToken);
  assert.equal(timers.size, 3);
});

test("failed correlation remains isolated from records in unrelated scopes", () => {
  const { logs, setTime, issue } = fixture({ capacity: 1, ttl: 5 });
  const journey = scope({}, {}, 100);
  const token = issue(journey);
  setTime(105);
  const replacement = scope({}, {}, 105);
  const replacementToken = issue(replacement);

  assert.deepEqual(logs.createRecord(sample, journey), unknown);
  assert.deepEqual(logs.createRecord(sample, { ...journey, board: {} }), unknown);
  assert.equal(logs.createRecord(sample, replacement).record.correlation, replacementToken);
  assert.notEqual(replacementToken, token);
  assert.equal(logs.createRecord(sample).status, "record");
});
