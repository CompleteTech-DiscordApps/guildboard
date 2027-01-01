import assert from "node:assert/strict";
import path from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";

const { evaluateResourceAdmission } = await import(
  pathToFileURL(path.resolve("apps/api/src/resource-admission.ts"))
);
const { createQuotaReleaseFixture } = await import(
  pathToFileURL(path.resolve("tests/support/fixture-quota-release.mjs"))
);

const scope = (guildRef, boardRef, socketRef, principalRef = "user-a") => ({
  guildRef,
  principalRef,
  boardRef,
  socketRef,
});
const demand = (scopeValue, amount, resourceClass = "requests") => ({
  version: 1,
  resourceClass,
  profileRef: "fixture-profile-1",
  scope: scopeValue,
  amount,
});
const profile = {
  version: 1,
  resourceClass: "requests",
  profileRef: "fixture-profile-1",
  maxPerAttempt: 10,
  limits: { global: 100, guild: 40, principal: 30, board: 20, socket: 12 },
};

function expectedBalance(live, target) {
  const matches = live.filter((entry) => entry.resourceClass === target.resourceClass);
  const same = (entry, key) => entry.scope[key] === target.scope[key];
  const sum = (predicate = () => true) =>
    matches.reduce((total, entry) => total + (predicate(entry) ? entry.amount : 0), 0);
  return {
    global: sum(),
    guild: sum((entry) => same(entry, "guildRef")),
    principal: sum((entry) => same(entry, "guildRef") && same(entry, "principalRef")),
    board: sum((entry) => same(entry, "guildRef") && same(entry, "boardRef")),
    socket: sum(
      (entry) =>
        same(entry, "guildRef") &&
        same(entry, "principalRef") &&
        same(entry, "boardRef") &&
        same(entry, "socketRef"),
    ),
  };
}

test("overlapping requests on one socket reserve and release their original demand", () => {
  const fixture = createQuotaReleaseFixture({ profile, evaluateResourceAdmission });
  const first = demand(scope("guild-a", "board-a", "socket-a"), 4);
  const second = demand(scope("guild-a", "board-a", "socket-a"), 5);
  const one = fixture.admit(first);
  const two = fixture.admit(second);
  assert.equal(one.admission.ok, true);
  assert.equal(two.admission.ok, true);
  assert.deepEqual(fixture.accountingFor(second).used, expectedBalance([first, second], second));
  assert.equal(fixture.complete(one.handle), true);
  assert.deepEqual(fixture.accountingFor(second).used, expectedBalance([second], second));
  assert.equal(fixture.cancel(two.handle), true);
  assert.deepEqual(fixture.accountingFor(second).used, expectedBalance([], second));
  fixture.teardown();
});

test("multiple sockets share board, principal, guild and global reservations", () => {
  const fixture = createQuotaReleaseFixture({ profile, evaluateResourceAdmission });
  const a = demand(scope("guild-a", "board-a", "socket-a"), 4);
  const b = demand(scope("guild-a", "board-a", "socket-b", "user-b"), 6);
  const first = fixture.admit(a);
  const second = fixture.admit(b);
  assert.equal(first.admission.ok, true);
  assert.equal(second.admission.ok, true);
  assert.deepEqual(fixture.accountingFor(a).used, expectedBalance([a, b], a));
  assert.deepEqual(fixture.accountingFor(b).used, expectedBalance([a, b], b));
  fixture.teardown();
});

test("a foreign guild contributes to global usage and a denial allocates no handle", () => {
  const foreign = demand(scope("guild-b", "board-z", "socket-z"), 93);
  const fixture = createQuotaReleaseFixture({
    profile,
    evaluateResourceAdmission,
    initial: [foreign],
  });
  const local = demand(scope("guild-a", "board-a", "socket-a"), 8);
  const denied = fixture.admit(local);
  assert.deepEqual(denied.admission, { ok: false, code: "RATE_LIMITED" });
  assert.equal(denied.handle, undefined);
  assert.equal(fixture.reservationCount, 1);
  assert.deepEqual(fixture.accountingFor(local).used, expectedBalance([foreign], local));
  assert.equal(fixture.complete(fixture.initialHandles[0]), true);
  const allowed = fixture.admit(local);
  assert.equal(allowed.admission.ok, true);
  assert.deepEqual(fixture.accountingFor(local).used, expectedBalance([local], local));
  fixture.teardown();
});

test("unmetered board and socket scopes stay null for named request scopes", () => {
  const unmeteredProfile = {
    ...profile,
    limits: { ...profile.limits, board: null, socket: null },
  };
  const fixture = createQuotaReleaseFixture({
    profile: unmeteredProfile,
    evaluateResourceAdmission,
  });
  const request = demand(scope("guild-a", "board-a", "socket-a"), 8);

  const admitted = fixture.admit(request);

  assert.equal(admitted.admission.ok, true);
  assert.deepEqual(fixture.accountingFor(request).used, {
    global: 8,
    guild: 8,
    principal: 8,
    board: null,
    socket: null,
  });
  assert.ok(admitted.handle);
  fixture.teardown();
});

test("release after a denial is recalculated from the live inventory", () => {
  const seed = demand(scope("guild-a", "board-a", "socket-a"), 7);
  const fixture = createQuotaReleaseFixture({
    profile,
    evaluateResourceAdmission,
    initial: [seed],
  });
  const request = demand(scope("guild-a", "board-a", "socket-a"), 6);
  const denied = fixture.admit(request);
  assert.equal(denied.admission.ok, false);
  assert.equal(denied.handle, undefined);
  assert.equal(fixture.complete(fixture.initialHandles[0]), true);
  const allowed = fixture.admit(request);
  assert.equal(allowed.admission.ok, true);
  assert.deepEqual(fixture.accountingFor(request).used, expectedBalance([request], request));
  fixture.teardown();
});

test("balances agree with an independent ledger through completion and cancellation", () => {
  const fixture = createQuotaReleaseFixture({ profile, evaluateResourceAdmission });
  const ledger = [];
  const handles = [];
  for (const [guild, board, socket, principal, amount] of [
    ["guild-a", "board-a", "socket-a", "user-a", 3],
    ["guild-a", "board-a", "socket-b", "user-b", 4],
    ["guild-b", "board-c", "socket-c", "user-c", 5],
    ["guild-a", "board-d", "socket-d", "user-a", 2],
  ]) {
    const next = demand(scope(guild, board, socket, principal), amount);
    const result = fixture.admit(next);
    assert.equal(result.admission.ok, true);
    handles.push(result.handle);
    ledger.push(next);
    for (const probe of ledger) {
      assert.deepEqual(fixture.accountingFor(probe).used, expectedBalance(ledger, probe));
    }
  }
  assert.equal(fixture.complete(handles[1]), true);
  ledger.splice(1, 1);
  assert.equal(fixture.cancel(handles[3]), true);
  ledger.splice(2, 1);
  for (const probe of ledger) {
    assert.deepEqual(fixture.accountingFor(probe).used, expectedBalance(ledger, probe));
  }
  fixture.teardown();
});

test("completion is idempotently refused and teardown invalidates stale handles", () => {
  const fixture = createQuotaReleaseFixture({ profile, evaluateResourceAdmission });
  const accepted = fixture.admit(demand(scope("guild-a", "board-a", "socket-a"), 2));
  assert.equal(accepted.admission.ok, true);
  assert.equal(fixture.complete(accepted.handle), true);
  assert.equal(fixture.complete(accepted.handle), false);
  assert.equal(fixture.cancel(accepted.handle), false);
  const stale = fixture.admit(demand(scope("guild-a", "board-a", "socket-a"), 2)).handle;
  fixture.teardown();
  assert.equal(fixture.complete(stale), false);
  assert.equal(fixture.cancel(stale), false);
  assert.equal(fixture.reservationCount, 0);
});
