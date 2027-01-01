import assert from "node:assert/strict";
import { test } from "node:test";
import { createFixtureMediaResolution } from "../support/fixture-media-resolution.mjs";

test("fractional device scale changes resolution while CSS dimensions stay fixed", () => {
  const fixture = createFixtureMediaResolution({
    cssWidth: 800,
    cssHeight: 600,
    devicePixelRatio: 1.25,
  });
  const query = fixture.matchMedia("(resolution: 1.25dppx)");
  const changes = [];
  query.addEventListener("change", (event) => changes.push([event.matches, event.media]));

  assert.deepEqual(
    [fixture.cssWidth, fixture.cssHeight, fixture.devicePixelRatio, query.matches],
    [800, 600, 1.25, true],
  );
  fixture.setReadings({ devicePixelRatio: 1.5 });
  assert.deepEqual([fixture.cssWidth, fixture.cssHeight, fixture.devicePixelRatio], [800, 600, 1.5]);
  assert.deepEqual(changes, [[false, "(resolution: 1.25dppx)"]]);
  fixture.dispose();
});

test("identical readings do not dispatch resolution changes", () => {
  const fixture = createFixtureMediaResolution({
    cssWidth: 720,
    cssHeight: 480,
    devicePixelRatio: 1.5,
  });
  const query = fixture.matchMedia("(resolution: 1.5dppx)");
  let calls = 0;
  query.addEventListener("change", () => calls++);

  fixture.setReadings({ cssWidth: 720, cssHeight: 480, devicePixelRatio: 1.5 });
  fixture.setReadings({});
  assert.equal(calls, 0);
  fixture.dispose();
});

test("exact resolution subscriptions observe a round trip between two screens", () => {
  const fixture = createFixtureMediaResolution({
    cssWidth: 1024,
    cssHeight: 768,
    devicePixelRatio: 1,
  });
  const one = fixture.matchMedia("(resolution: 1dppx)");
  const two = fixture.matchMedia("(resolution: 2dppx)");
  const seen = [];
  one.addEventListener("change", (event) => seen.push(["one", event.matches]));
  two.onchange = (event) => seen.push(["two", event.matches]);

  fixture.setReadings({ devicePixelRatio: 2 });
  fixture.setReadings({ devicePixelRatio: 1 });
  assert.deepEqual(seen, [
    ["one", false],
    ["two", true],
    ["one", true],
    ["two", false],
  ]);
  assert.deepEqual([fixture.cssWidth, fixture.cssHeight], [1024, 768]);
  fixture.dispose();
});

test("a subscription armed during delivery waits for the next dispatch", () => {
  const fixture = createFixtureMediaResolution({
    cssWidth: 640,
    cssHeight: 360,
    devicePixelRatio: 1,
  });
  const oldQuery = fixture.matchMedia("(resolution: 1dppx)");
  const seen = [];
  let newQuery;
  oldQuery.addEventListener("change", () => {
    seen.push("old");
    newQuery = fixture.matchMedia("(resolution: 1.25dppx)");
    newQuery.addEventListener("change", (event) => seen.push(`new:${event.matches}`));
  });

  fixture.setReadings({ devicePixelRatio: 1.25 });
  assert.equal(newQuery.matches, true);
  assert.deepEqual(seen, ["old"]);
  fixture.setReadings({ devicePixelRatio: 1.5 });
  assert.deepEqual(seen, ["old", "new:false"]);
  fixture.dispose();
});

test("removing a later listener during dispatch suppresses its callback", () => {
  const fixture = createFixtureMediaResolution({
    cssWidth: 500,
    cssHeight: 400,
    devicePixelRatio: 1,
  });
  const query = fixture.matchMedia("(resolution: 1dppx)");
  const seen = [];
  const later = () => seen.push("later");
  let removeLater;
  query.addEventListener("change", () => {
    seen.push("first");
    removeLater();
  });
  query.addEventListener("change", later);
  removeLater = () => query.removeEventListener("change", later);

  fixture.setReadings({ devicePixelRatio: 1.5 });
  assert.deepEqual(seen, ["first"]);
  fixture.dispose();
});

test("disposal during delivery cancels remaining and reentrant pending notifications", () => {
  const fixture = createFixtureMediaResolution({
    cssWidth: 800,
    cssHeight: 600,
    devicePixelRatio: 1,
  });
  const query = fixture.matchMedia("(resolution: 1dppx)");
  const seen = [];
  query.addEventListener("change", () => {
    seen.push("first");
    fixture.setReadings({ devicePixelRatio: 2 });
    fixture.dispose();
  });
  query.addEventListener("change", () => seen.push("later"));

  fixture.setReadings({ devicePixelRatio: 1.5 });
  assert.deepEqual(seen, ["first"]);
  assert.throws(() => fixture.setReadings({ devicePixelRatio: 1 }), /disposed/i);
  assert.throws(() => fixture.matchMedia("(resolution: 2dppx)"), /disposed/i);
});

test("invalid, non-finite, and excessive readings and unsupported queries are rejected", () => {
  for (const readings of [
    { cssWidth: 0, cssHeight: 100, devicePixelRatio: 1 },
    { cssWidth: -1, cssHeight: 100, devicePixelRatio: 1 },
    { cssWidth: 100, cssHeight: 100, devicePixelRatio: 0 },
    { cssWidth: 100, cssHeight: 100, devicePixelRatio: Number.NaN },
    { cssWidth: 100, cssHeight: 100, devicePixelRatio: Number.POSITIVE_INFINITY },
    { cssWidth: 100, cssHeight: 100, devicePixelRatio: 1000 },
    { cssWidth: 1_000_000, cssHeight: 100, devicePixelRatio: 1 },
    { cssWidth: 100, cssHeight: 1_000_000, devicePixelRatio: 1 },
  ]) {
    assert.throws(() => createFixtureMediaResolution(readings), TypeError);
  }

  const fixture = createFixtureMediaResolution({
    cssWidth: 100,
    cssHeight: 100,
    devicePixelRatio: 1,
  });
  assert.throws(() => fixture.setReadings({ devicePixelRatio: Number.NaN }), TypeError);
  assert.throws(() => fixture.setReadings({ cssHeight: 0 }), TypeError);
  assert.throws(() => fixture.matchMedia("(min-resolution: 1dppx)"), TypeError);
  assert.throws(() => fixture.matchMedia("not a media query"), TypeError);
  fixture.dispose();
});
