import assert from "node:assert/strict";
import { test } from "node:test";
import { createFixtureFontReadiness } from "../support/fixture-font-readiness.mjs";

test("holds fallback measurement until simultaneous font requests settle and the cycle completes", async () => {
  const fonts = createFixtureFontReadiness();
  const firstReady = fonts.ready();
  const secondReady = fonts.ready();
  assert.equal(firstReady, secondReady);

  const body = fonts.request("Guildboard Sans");
  const canvas = fonts.request("Guildboard Display");
  const measurements = ["fallback"];
  fonts.subscribe(() => measurements.push("fresh"));
  let readySettled = false;
  firstReady.then(() => {
    readySettled = true;
  });

  fonts.loaded("Guildboard Sans");
  assert.deepEqual(await body, { family: "Guildboard Sans", status: "loaded" });
  assert.deepEqual(measurements, ["fallback"]);
  assert.equal(fonts.snapshot().requests[1].status, "pending");
  await Promise.resolve();
  assert.equal(readySettled, false);
  fonts.loaded("Guildboard Display");
  fonts.completeCycle();
  assert.deepEqual(measurements, ["fallback", "fresh"]);
});

test("reports a failed family beside a successful family when the cycle ends", async () => {
  const fonts = createFixtureFontReadiness();
  const successful = fonts.request("Working Face");
  const failed = fonts.request("Missing Face");
  const failure = assert.rejects(failed, /unavailable/);
  const ready = fonts.ready();

  fonts.failed("Missing Face", "unavailable");
  fonts.loaded("Working Face");
  assert.deepEqual(await successful, { family: "Working Face", status: "loaded" });
  await failure;
  // A new readiness read shares the current cycle promise; completion must wait
  // for the explicit end-of-cycle signal after all individual outcomes settle.
  assert.equal(fonts.ready(), ready);
  const cycle = fonts.completeCycle();
  assert.deepEqual(cycle.requests, [
    { family: "Working Face", status: "loaded" },
    { family: "Missing Face", status: "failed" },
  ]);
  assert.equal(await ready, cycle);
});

test("refuses completion with pending requests and leaves the cycle unchanged", () => {
  const fonts = createFixtureFontReadiness();
  const pending = fonts.request("Late Face");
  pending.catch(() => {});
  const before = fonts.snapshot();
  assert.throws(() => fonts.completeCycle(), /pending/);
  assert.deepEqual(fonts.snapshot(), before);
  fonts.loaded("Late Face");
  assert.throws(() => fonts.loaded("Late Face"), /not pending/);
  fonts.completeCycle();
});

test("disposal removes a subscriber and does not notify it in later cycles", () => {
  const fonts = createFixtureFontReadiness();
  let notifications = 0;
  const dispose = fonts.subscribe(() => notifications++);
  fonts.completeCycle();
  dispose();
  dispose();
  fonts.request("After Dispose");
  fonts.loaded("After Dispose");
  fonts.completeCycle();
  assert.equal(notifications, 1);
});

test("a readiness callback can reentrantly start a distinct next cycle", async () => {
  const fonts = createFixtureFontReadiness();
  const firstReady = fonts.ready();
  let nextReady;
  const dispose = fonts.subscribe((cycle) => {
    if (cycle.id === 0) {
      fonts.request("Reentrant Face");
      nextReady = fonts.ready();
    }
  });

  fonts.request("Initial Face");
  fonts.loaded("Initial Face");
  fonts.completeCycle();
  assert.equal((await firstReady).id, 0);
  assert.ok(nextReady);
  assert.notEqual(nextReady, firstReady);
  assert.equal(fonts.snapshot().id, 1);
  fonts.loaded("Reentrant Face");
  dispose();
  assert.equal(fonts.completeCycle().id, 1);
});

test("readiness state and promises are independent between documents", async () => {
  const firstDocument = createFixtureFontReadiness();
  const secondDocument = createFixtureFontReadiness();
  const firstReady = firstDocument.ready();
  const secondReady = secondDocument.ready();
  firstDocument.request("Shared Name");
  const secondRequest = secondDocument.request("Shared Name");
  const secondFailure = assert.rejects(secondRequest, /document face unavailable/);
  firstDocument.loaded("Shared Name");

  assert.notEqual(firstReady, secondReady);
  assert.equal(firstDocument.snapshot().requests[0].status, "loaded");
  assert.equal(secondDocument.snapshot().requests[0].status, "pending");
  firstDocument.completeCycle();
  assert.equal((await firstReady).id, 0);
  secondDocument.failed("Shared Name", "document face unavailable");
  await secondFailure;
  secondDocument.completeCycle();
  assert.equal((await secondReady).requests[0].status, "failed");
});

test("invalid names and outcomes do not mutate fixture state", () => {
  const fonts = createFixtureFontReadiness();
  const before = fonts.snapshot();
  assert.throws(() => fonts.request(""), TypeError);
  assert.throws(() => fonts.request("x".repeat(129)), TypeError);
  assert.throws(() => fonts.loaded("unknown"), /not pending/);
  assert.throws(() => fonts.failed("unknown", "x".repeat(257)), TypeError);
  assert.throws(() => fonts.subscribe(null), TypeError);
  assert.deepEqual(fonts.snapshot(), before);
});
