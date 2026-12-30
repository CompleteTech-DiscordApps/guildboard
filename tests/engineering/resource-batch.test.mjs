import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { pathToFileURL } from "node:url";

const output = mkdtempSync(path.join(os.tmpdir(), "gb-resource-batch-"));
after(() => rmSync(output, { recursive: true, force: true }));
writeFileSync(path.join(output, "package.json"), '{"type":"module"}');
const build = spawnSync(
  process.execPath,
  ["node_modules/typescript/lib/tsc.js", "-p", "apps/api/tsconfig.json", "--outDir", output],
  { encoding: "utf8" },
);
assert.equal(build.status, 0, build.stderr + build.stdout);
const { evaluateResourceAdmission } = await import(
  pathToFileURL(path.join(output, "resource-admission.js"))
);
const { createResourceBatchEvaluator } = await import(
  pathToFileURL(path.resolve("tests/support/resource-batch.mjs"))
);
const evaluateResourceBatch = createResourceBatchEvaluator(evaluateResourceAdmission);

const allow = { decision: { ok: true } };
const denied = { decision: { ok: false, code: "RATE_LIMITED" } };

function fixtures(resourceClass = "storage-bytes", limits = {}) {
  const epoch = { version: 1, resourceClass, profileRef: `${resourceClass}-profile` };
  const defaultScope = {
    guildRef: "g1",
    principalRef: "p1",
    boardRef: "b1",
    socketRef: "s1",
  };
  const profile = {
    ...epoch,
    maxPerAttempt: 20,
    limits: { global: 100, guild: 100, principal: 100, board: 100, socket: 100, ...limits },
  };
  const accounting = (scope = defaultScope, used = {}) => ({
    ...epoch,
    scope,
    used: { global: 0, guild: 0, principal: 0, board: 0, socket: 0, ...used },
  });
  const demand = (scope = defaultScope, amount = 1) => ({ ...epoch, scope, amount });
  return { profile, accounting, demand, defaultScope };
}

function canonicalUsage(batch) {
  return batch.proposedUsage
    .map(({ resourceClass, profileRef, scope, amount }) => ({
      resourceClass,
      profileRef,
      scope,
      amount,
    }))
    .sort((left, right) => JSON.stringify(left).localeCompare(JSON.stringify(right)));
}

test("accounts combined demands at every active scope ceiling", () => {
  for (const dimension of ["global", "guild", "principal", "board", "socket"]) {
    const { profile, accounting, demand, defaultScope } = fixtures("storage-bytes", {
      [dimension]: 10,
    });
    const exact = [demand(defaultScope, 4), demand(defaultScope, 6)];
    const above = [demand(defaultScope, 4), demand(defaultScope, 7)];
    const snapshots = [accounting(defaultScope)];
    assert.deepEqual(
      evaluateResourceBatch({ profiles: [profile], demands: exact, accounting: snapshots }).decision,
      { ok: true },
      `${dimension} accepts the exact ceiling`,
    );
    assert.deepEqual(
      evaluateResourceBatch({ profiles: [profile], demands: above, accounting: snapshots }),
      denied,
      `${dimension} denies a combined excess`,
    );
  }
});

test("denies a split excess after preliminary allows and exposes no proposed usage", () => {
  const { profile, accounting, demand, defaultScope } = fixtures("storage-bytes", {
    principal: 10,
  });
  const demands = [demand(defaultScope, 4), demand(defaultScope, 4), demand(defaultScope, 3)];
  const snapshots = [accounting(defaultScope)];
  const original = structuredClone(snapshots);
  const result = evaluateResourceBatch({
    profiles: [profile],
    demands,
    accounting: snapshots,
  });
  assert.deepEqual(result, denied);
  assert.deepEqual(snapshots, original);
});

test("keeps principal, board and socket totals independent while sharing overlaps", () => {
  const { profile, accounting, demand, defaultScope } = fixtures("storage-bytes", {
    global: 100,
    guild: 100,
    principal: 10,
    board: 10,
    socket: 10,
  });
  const scopes = [
    defaultScope,
    { ...defaultScope, principalRef: "p2", socketRef: "s2" },
    { ...defaultScope, boardRef: "b2", socketRef: "s3" },
  ];
  const demands = scopes.map((scope) => demand(scope, 5));
  const snapshots = scopes.map((scope) => accounting(scope));
  assert.deepEqual(
    evaluateResourceBatch({ profiles: [profile], demands, accounting: snapshots }).decision,
    { ok: true },
  );
});

test("keeps resource classes independent and fails closed when a profile is missing", () => {
  const bytes = fixtures("storage-bytes");
  const requests = fixtures("requests");
  const byteDemand = bytes.demand(bytes.defaultScope, 7);
  const requestDemand = requests.demand(bytes.defaultScope, 7);
  const result = evaluateResourceBatch({
    profiles: [bytes.profile, requests.profile],
    demands: [byteDemand, requestDemand],
    accounting: [bytes.accounting(bytes.defaultScope), requests.accounting(bytes.defaultScope)],
  });
  assert.deepEqual(result.decision, { ok: true });
  assert.equal(result.proposedUsage.length, 2);
  assert.deepEqual(
    evaluateResourceBatch({
      profiles: [bytes.profile],
      demands: [byteDemand, requestDemand],
      accounting: [bytes.accounting(bytes.defaultScope), requests.accounting(bytes.defaultScope)],
    }),
    { decision: { ok: false, code: "DEPENDENCY_UNAVAILABLE" } },
  );
});

test("does not mutate source balances and reordering admissible demands preserves totals", () => {
  const { profile, accounting, demand, defaultScope } = fixtures("storage-bytes");
  const scopes = [
    defaultScope,
    { ...defaultScope, principalRef: "p2" },
    { ...defaultScope, boardRef: "b2" },
  ];
  const demands = [demand(scopes[0], 3), demand(scopes[1], 4), demand(scopes[2], 5)];
  const snapshots = scopes.map((scope, index) =>
    accounting(scope, { global: index + 1, guild: index + 2, principal: 2, board: 3, socket: 4 }),
  );
  const original = structuredClone(snapshots);
  const forward = evaluateResourceBatch({ profiles: [profile], demands, accounting: snapshots });
  const reverse = evaluateResourceBatch({
    profiles: [profile],
    demands: [...demands].reverse(),
    accounting: snapshots,
  });
  assert.deepEqual(forward.decision, { ok: true });
  assert.deepEqual(reverse.decision, { ok: true });
  assert.deepEqual(canonicalUsage(forward), canonicalUsage(reverse));
  assert.deepEqual(snapshots, original);
});
