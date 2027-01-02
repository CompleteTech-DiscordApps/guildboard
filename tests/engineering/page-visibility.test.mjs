import assert from "node:assert/strict";
import { test } from "node:test";
import { createTestClock } from "../support/clock.mjs";
import { createPageVisibility } from "../support/page-visibility.mjs";

test("two tabs have independent visibility, focus, connectivity, and clock work", async () => {
  const clock = createTestClock();
  const first = createPageVisibility({ clock });
  const second = createPageVisibility({ clock });
  const observed = [];
  first.addEventListener("visibilitychange", () => observed.push(["first", first.state]));
  second.addEventListener("visibilitychange", () => observed.push(["second", second.state]));

  first.setConnected(false);
  first.setFocused(false);
  first.setVisibilityState("hidden");
  let firstTimer = 0;
  let secondTimer = 0;
  first.schedule(5, () => firstTimer++);
  second.schedule(5, () => secondTimer++);
  await clock.advanceByAsync(5);

  assert.equal(firstTimer, 1);
  assert.equal(secondTimer, 1);
  assert.equal(first.state.visibilityState, "hidden");
  assert.equal(first.state.connected, false);
  assert.equal(first.state.focused, false);
  assert.equal(second.state.visibilityState, "visible");
  assert.equal(second.state.connected, true);
  assert.equal(second.state.focused, true);
  assert.equal(observed.length, 1);
  assert.equal(observed[0][1].visibilityState, "hidden");
  first.dispose();
  second.dispose();
});

test("same-state updates are quiet while repeated lifecycle transitions retain persisted flags", () => {
  const clock = createTestClock();
  const page = createPageVisibility({ clock });
  const seen = [];
  for (const type of ["visibilitychange", "pagehide", "pageshow"]) {
    page.addEventListener(type, (event) => seen.push({ type, persisted: event.persisted, state: page.state }));
  }

  assert.equal(page.setVisibilityState("visible"), false);
  assert.equal(page.pagehide(true), true);
  assert.equal(page.pageshow(true), true);
  assert.equal(page.pagehide(true), true);
  assert.equal(page.pageshow(true), true);
  assert.equal(page.setVisibilityState("visible"), false);

  assert.deepEqual(seen.map(({ type, persisted }) => [type, persisted]), [
    ["visibilitychange", undefined],
    ["pagehide", true],
    ["visibilitychange", undefined],
    ["pageshow", true],
    ["visibilitychange", undefined],
    ["pagehide", true],
    ["visibilitychange", undefined],
    ["pageshow", true],
  ]);
  assert.ok(seen.every(({ state }) => Object.isFrozen(state)));
  assert.equal(page.state.documentId, 1);
  page.dispose();
});

test("listeners removed during delivery do not run later in the same dispatch", () => {
  const clock = createTestClock();
  const page = createPageVisibility({ clock });
  const calls = [];
  const removed = () => calls.push("removed");
  page.addEventListener("visibilitychange", () => {
    calls.push("remover");
    page.removeEventListener("visibilitychange", removed);
  });
  page.addEventListener("visibilitychange", removed);

  page.setVisibilityState("hidden");
  assert.deepEqual(calls, ["remover"]);
  page.dispose();
});

test("dispose cancels scheduled work and makes later lifecycle changes inert", async () => {
  const clock = createTestClock();
  const page = createPageVisibility({ clock });
  let called = false;
  page.schedule(10, () => { called = true; });

  assert.equal(page.dispose(), true);
  assert.equal(page.dispose(), false);
  assert.equal(page.state.disposed, true);
  assert.equal(page.state.visibilityState, "visible");
  assert.equal(page.setVisibilityState("hidden"), false);
  assert.equal(page.pagehide(false), false);
  assert.equal(page.pageshow(false), false);
  assert.equal(page.schedule(1, () => { called = true; }), null);
  await clock.advanceByAsync(20);
  assert.equal(called, false);
  assert.equal(clock.pendingCount(), 0);
});

test("a late callback from a discarded document is fenced after a new pageshow", async () => {
  const clock = createTestClock();
  const page = createPageVisibility({ clock });
  const called = [];
  page.schedule(10, (state) => called.push(state.documentId));

  page.pagehide(false);
  page.pageshow(false);
  assert.equal(page.state.documentId, 2);
  await clock.advanceByAsync(10);

  assert.deepEqual(called, []);
  page.dispose();
});

test("the fixture does not create or replace browser globals", () => {
  const names = ["document", "window", "navigator"];
  const before = new Map(names.map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  const page = createPageVisibility({ clock: createTestClock() });
  page.pagehide(true);
  page.pageshow(true);
  page.dispose();
  for (const name of names) {
    assert.deepEqual(Object.getOwnPropertyDescriptor(globalThis, name), before.get(name));
  }
});
