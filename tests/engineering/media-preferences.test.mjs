import assert from "node:assert/strict";
import test from "node:test";
import { createMediaPreferences } from "../support/media-preferences.mjs";

test("registered exact queries return independently subscribable handles", (t) => {
  const preferences = createMediaPreferences({
    "(prefers-color-scheme: dark)": false,
    "(forced-colors: active)": false,
    "(prefers-reduced-motion: reduce)": false,
  });
  t.after(() => preferences.dispose());

  const darkA = preferences.matchMedia("(prefers-color-scheme: dark)");
  const darkB = preferences.matchMedia("(prefers-color-scheme: dark)");
  assert.notEqual(darkA, darkB);
  assert.equal(darkA.matches, false);
  assert.equal(darkB.matches, false);
  assert.equal(darkA.media, "(prefers-color-scheme: dark)");
  assert.throws(() => preferences.matchMedia("(prefers-color-scheme:light)"), /Unsupported/);

  const changesA = [];
  const changesB = [];
  darkA.addEventListener("change", (event) => changesA.push([event.matches, event.media]));
  darkB.addListener((event) => changesB.push([event.matches, event.media]));
  preferences.setMatches({ "(prefers-color-scheme: dark)": true });
  assert.equal(darkA.matches, true);
  assert.equal(darkB.matches, true);
  assert.deepEqual(changesA, [[true, "(prefers-color-scheme: dark)"]]);
  assert.deepEqual(changesB, [[true, "(prefers-color-scheme: dark)"]]);
});

test("bundled updates are visible to every listener before notification", (t) => {
  const preferences = createMediaPreferences({
    "(prefers-color-scheme: dark)": false,
    "(forced-colors: active)": false,
    "(prefers-reduced-motion: reduce)": false,
  });
  t.after(() => preferences.dispose());
  const observed = [];
  for (const query of [
    "(prefers-color-scheme: dark)",
    "(forced-colors: active)",
    "(prefers-reduced-motion: reduce)",
  ]) {
    preferences.matchMedia(query).addEventListener("change", () => {
      observed.push([
        preferences.matchMedia("(prefers-color-scheme: dark)").matches,
        preferences.matchMedia("(forced-colors: active)").matches,
        preferences.matchMedia("(prefers-reduced-motion: reduce)").matches,
      ]);
    });
  }
  preferences.setMatches({
    "(prefers-color-scheme: dark)": true,
    "(forced-colors: active)": true,
    "(prefers-reduced-motion: reduce)": true,
  });
  assert.deepEqual(observed, [
    [true, true, true],
    [true, true, true],
    [true, true, true],
  ]);

  preferences.setMatches({ "(prefers-color-scheme: dark)": true });
  assert.equal(observed.length, 3);
});

test("listener removal during dispatch prevents later delivery", (t) => {
  const preferences = createMediaPreferences({ "(forced-colors: active)": false });
  t.after(() => preferences.dispose());
  const list = preferences.matchMedia("(forced-colors: active)");
  const calls = [];
  const removed = () => calls.push("removed");
  list.addEventListener("change", () => {
    calls.push("first");
    list.removeEventListener("change", removed);
  });
  list.addEventListener("change", removed);
  list.onchange = (event) => calls.push(`onchange:${event.matches}`);
  preferences.setMatches({ "(forced-colors: active)": true });
  assert.deepEqual(calls, ["first", "onchange:true"]);
});

test("two environments are isolated and disposed handles stay stale", (t) => {
  const query = "(prefers-reduced-motion: reduce)";
  const first = createMediaPreferences({ [query]: false });
  const second = createMediaPreferences({ [query]: false });
  t.after(() => {
    first.dispose();
    second.dispose();
  });
  const firstHandle = first.matchMedia(query);
  const secondHandle = second.matchMedia(query);
  let calls = 0;
  firstHandle.addEventListener("change", () => calls++);
  secondHandle.addEventListener("change", () => calls++);
  first.setMatches({ [query]: true });
  assert.equal(firstHandle.matches, true);
  assert.equal(secondHandle.matches, false);
  assert.equal(calls, 1);

  first.dispose();
  first.dispose();
  assert.equal(firstHandle.matches, true);
  firstHandle.onchange = () => calls++;
  firstHandle.addListener(() => calls++);
  assert.equal(firstHandle.onchange, null);
  assert.throws(() => first.setMatches({ [query]: false }), /disposed/);
  second.setMatches({ [query]: true });
  assert.equal(secondHandle.matches, true);
  assert.equal(calls, 2);
});

test("unknown update keys and invalid values do not partially update the environment", (t) => {
  const preferences = createMediaPreferences({
    "(forced-colors: active)": false,
    "(prefers-reduced-motion: reduce)": false,
  });
  t.after(() => preferences.dispose());
  const forced = preferences.matchMedia("(forced-colors: active)");
  const motion = preferences.matchMedia("(prefers-reduced-motion: reduce)");
  assert.throws(
    () => preferences.setMatches({ "(forced-colors: active)": true, "(unknown: query)": true }),
    /Unsupported/,
  );
  assert.throws(
    () =>
      preferences.setMatches({
        "(forced-colors: active)": true,
        "(prefers-reduced-motion: reduce)": 1,
      }),
    /boolean/,
  );
  assert.equal(forced.matches, false);
  assert.equal(motion.matches, false);
});
