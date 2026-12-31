import assert from "node:assert/strict";
import test from "node:test";
import { createFontMeasurementFixture } from "../support/font-measurement.mjs";

const fallback = "16px Fallback";
const ready = "18px Ready";

function makeFixture(options = {}) {
  return createFontMeasurementFixture({
    fallbackFont: fallback,
    measurements: {
      [fallback]: {
        "office ligature": { width: 92, ascent: 12, descent: 3 },
        first: { width: 28, ascent: 11, descent: 2 },
        second: { width: 35, ascent: 11, descent: 2 },
        replacement: { width: 64, ascent: 12, descent: 3 },
      },
      [ready]: {
        "office ligature": { width: 87.5, ascent: 14, descent: 4 },
        first: { width: 24, ascent: 13, descent: 3 },
        second: { width: 31, ascent: 13, descent: 3 },
        replacement: { width: 58, ascent: 14, descent: 4 },
      },
    },
    ...options,
  });
}

test("uses complete supplied runs, including ligatures, and logs opaque call order", async () => {
  const fixture = makeFixture();
  assert.deepEqual(await fixture.measureText("run-1", "office ligature"), {
    font: fallback,
    width: 92,
    ascent: 12,
    descent: 3,
  });
  assert.deepEqual(fixture.snapshot().order, ["run-1"]);
  fixture.dispose();
});

test("holds separate multiline runs until the replacement font is ready", async () => {
  const fixture = makeFixture();
  fixture.switchFont(ready);
  const first = fixture.measureText("line-a", "first");
  const second = fixture.measureText("line-b", "second");
  assert.deepEqual(fixture.snapshot().order, ["line-a", "line-b"]);
  fixture.settleReady();
  assert.equal((await first).width, 24);
  assert.equal((await second).width, 31);
  assert.equal(fixture.snapshot().state, "ready");
  fixture.dispose();
});

test("failed font loading explicitly settles pending calls with fallback metrics", async () => {
  const fixture = makeFixture();
  fixture.switchFont(ready);
  const pending = fixture.measureText("failed-run", "first");
  fixture.settleFailed();
  assert.equal((await pending).font, fallback);
  assert.equal(fixture.snapshot().state, "failed");
  fixture.dispose();
});

test("replacement font selection changes subsequent measurements", async () => {
  const fixture = makeFixture();
  fixture.switchFont(ready);
  fixture.settleReady();
  assert.equal((await fixture.measureText("before", "replacement")).width, 58);
  fixture.switchFont(fallback);
  const pending = fixture.measureText("during-replacement", "replacement");
  fixture.settleReady();
  assert.equal((await pending).width, 64);
  assert.equal(fixture.snapshot().activeFont, fallback);
  fixture.dispose();
});

test("disposal rejects late pending work and a later completion cannot revive it", async () => {
  const fixture = makeFixture();
  fixture.switchFont(ready);
  const pending = fixture.measureText("late-run", "first");
  fixture.dispose();
  await assert.rejects(pending, /disposed/);
  assert.throws(() => fixture.settleReady(), /disposed/);
  assert.equal(fixture.snapshot().state, "loading");
});

test("independent consumers have isolated state and measurement order", async () => {
  const first = makeFixture();
  const second = makeFixture();
  first.switchFont(ready);
  const pending = first.measureText("consumer-one", "first");
  assert.equal((await second.measureText("consumer-two", "first")).width, 28);
  second.dispose();
  first.settleReady();
  assert.equal((await pending).width, 24);
  assert.deepEqual(first.snapshot().order, ["consumer-one"]);
  assert.deepEqual(second.snapshot().order, ["consumer-two"]);
  first.dispose();
});

test("unknown runs and invalid or over-limit labels fail without guessed measurements", async () => {
  const fixture = makeFixture({ maxOrderEntries: 1 });
  await assert.rejects(fixture.measureText("known-label", "not supplied"), /No fixture measurement/);
  assert.deepEqual(fixture.snapshot().order, ["known-label"]);
  assert.throws(() => fixture.measureText("contains spaces", "first"), /opaque/);
  assert.throws(() => fixture.measureText("second-label", "first"), /order limit/);
  assert.deepEqual(fixture.snapshot().order, ["known-label"]);
  fixture.dispose();
});

test("invalid finite metrics and descriptors are rejected at fixture creation", () => {
  assert.throws(
    () =>
      makeFixture({
        measurements: { [fallback]: { first: { width: Infinity, ascent: 1, descent: 0 } } },
      }),
    /metrics/,
  );
  assert.throws(() => makeFixture({ fallbackFont: "missing" }), /Fallback font/);
});
