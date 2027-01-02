import assert from "node:assert/strict";
import { test } from "node:test";
import { createSqlLockWaitFixture } from "../support/fixture-sql-lock-waits.mjs";

test("uncontended acquisition resolves and explicit release frees its resource", async () => {
  const fixture = createSqlLockWaitFixture();
  const request = fixture.acquire("tx-a", "row-1");
  const lease = await request.promise;
  assert.deepEqual(fixture.snapshot().locks, [{ resource: "row-1", owner: "tx-a", queued: [] }]);
  assert.equal(fixture.release(lease), true);
  assert.equal(fixture.snapshot().locks[0].owner, undefined);
  assert.equal(fixture.close(), true);
});

test("three queued waiters remain ordered and pass the lease one at a time", async () => {
  const fixture = createSqlLockWaitFixture();
  const first = await fixture.acquire("holder", "key").promise;
  const requests = ["waiter-1", "waiter-2", "waiter-3"].map((owner) => fixture.acquire(owner, "key"));
  assert.deepEqual(fixture.snapshot().locks[0].queued, ["waiter-1", "waiter-2", "waiter-3"]);
  const observed = [];
  let lease = first;
  for (const request of requests) {
    assert.equal(fixture.release(lease), true);
    lease = await request.promise;
    observed.push(lease.owner);
  }
  assert.deepEqual(observed, ["waiter-1", "waiter-2", "waiter-3"]);
  assert.equal(fixture.release(lease), true);
  fixture.close();
});

test("a detached wait graph identifies a two-resource cycle without selecting a victim", async () => {
  const fixture = createSqlLockWaitFixture();
  const aResource = await fixture.acquire("tx-a", "resource-a").promise;
  const bResource = await fixture.acquire("tx-b", "resource-b").promise;
  const aWait = fixture.acquire("tx-a", "resource-b");
  const bWait = fixture.acquire("tx-b", "resource-a");
  const pending = Promise.allSettled([aWait.promise, bWait.promise]);
  const view = fixture.snapshot();
  assert.deepEqual(view.cycles, [["tx-a", "tx-b", "tx-a"]]);
  assert.equal(Object.isFrozen(view), true);
  assert.equal(Object.isFrozen(view.waitGraph), true);
  assert.equal(aWait.cancel(), true);
  assert.equal((await aWait.promise.catch((error) => error.name)), "AbortError");
  assert.deepEqual(fixture.snapshot().cycles, []);
  assert.equal(fixture.release(aResource), true);
  const grantedToB = await bWait.promise;
  assert.equal(grantedToB.owner, "tx-b");
  await pending;
  fixture.release(bResource);
  fixture.release(grantedToB);
  fixture.close();
});

test("rollback releases several locks and hands them to their queued owners", async () => {
  const fixture = createSqlLockWaitFixture();
  const heldA = await fixture.acquire("tx-a", "one").promise;
  const heldB = await fixture.acquire("tx-a", "two").promise;
  const oneWait = fixture.acquire("tx-b", "one");
  const twoWait = fixture.acquire("tx-c", "two");
  const settled = Promise.all([oneWait.promise, twoWait.promise]);
  assert.equal(fixture.rollback("tx-a"), 2);
  const [one, two] = await settled;
  assert.deepEqual([one.owner, two.owner], ["tx-b", "tx-c"]);
  assert.equal(fixture.release(heldA), false);
  assert.equal(fixture.release(heldB), false);
  fixture.release(one);
  fixture.release(two);
  fixture.close();
});

test("stale release cannot unlock a resource after ownership changes", async () => {
  const fixture = createSqlLockWaitFixture();
  const original = await fixture.acquire("tx-a", "shared").promise;
  const waiting = fixture.acquire("tx-b", "shared");
  const next = waiting.promise;
  assert.equal(fixture.release(original), true);
  const replacement = await next;
  assert.equal(fixture.release(original), false);
  assert.equal(fixture.snapshot().locks[0].owner, "tx-b");
  assert.equal(fixture.release(replacement), true);
  fixture.close();
});

test("cleanup rejects pending promises, clears ownership and is idempotent", async () => {
  const fixture = createSqlLockWaitFixture();
  await fixture.acquire("holder", "occupied").promise;
  const requests = [fixture.acquire("pending-a", "occupied"), fixture.acquire("pending-b", "occupied")];
  const results = Promise.all(requests.map(({ promise }) => promise.catch((error) => error.message)));
  assert.equal(fixture.close(), true);
  assert.deepEqual(await results, [
    "Fixture closed while acquisition was pending",
    "Fixture closed while acquisition was pending",
  ]);
  assert.equal(fixture.snapshot().locks[0].owner, undefined);
  assert.equal(fixture.close(), false);
  assert.throws(() => fixture.acquire("late", "occupied"), /closed/);
});

test("bounds and fixture instances are isolated", async () => {
  const first = createSqlLockWaitFixture({ maxOwners: 3, maxResources: 1, maxQueued: 1 });
  const second = createSqlLockWaitFixture({ maxOwners: 2, maxResources: 1, maxQueued: 1 });
  const one = await first.acquire("same-owner", "same-key").promise;
  const two = await second.acquire("same-owner", "same-key").promise;
  const queued = first.acquire("waiter", "same-key");
  assert.throws(() => first.acquire("overflow", "same-key"), /Queued work/);
  assert.equal(first.snapshot().owners.includes("overflow"), false);
  assert.throws(() => first.acquire("fresh", "another-key"), /Resource limit/);
  assert.equal(second.snapshot().locks[0].owner, "same-owner");
  assert.equal(first.release(one), true);
  assert.equal((await queued.promise).owner, "waiter");
  first.release(two); // A foreign fixture's lease cannot affect the other fixture.
  assert.equal(first.snapshot().locks[0].owner, "waiter");
  first.close();
  second.close();
});

test("cancellation removes only its own pending acquisition", async () => {
  const fixture = createSqlLockWaitFixture();
  const held = await fixture.acquire("holder", "key").promise;
  const cancelled = fixture.acquire("cancelled", "key");
  const retained = fixture.acquire("retained", "key");
  const cancelledResult = cancelled.promise.catch((error) => error.name);
  assert.equal(cancelled.cancel(), true);
  assert.equal(cancelled.cancel(), false);
  assert.equal(await cancelledResult, "AbortError");
  assert.deepEqual(fixture.snapshot().locks[0].queued, ["retained"]);
  fixture.release(held);
  const retainedLease = await retained.promise;
  assert.equal(retainedLease.owner, "retained");
  fixture.release(retainedLease);
  fixture.close();
});
