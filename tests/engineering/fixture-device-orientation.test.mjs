import assert from "node:assert/strict";
import { test } from "node:test";
import { createTestClock } from "../support/clock.mjs";
import { createFakeVisualViewport } from "../support/fixture-visual-viewport.mjs";
import { createFakeDeviceOrientation } from "../support/fixture-device-orientation.mjs";

const viewportSnapshot = {
  layoutWidth: 400,
  layoutHeight: 800,
  width: 400,
  height: 800,
  scale: 1,
  offsetLeft: 0,
  offsetTop: 0,
};

const portrait = { type: "portrait-primary", angle: 0 };
const landscape = { type: "landscape-primary", angle: 90 };

function setup() {
  const clock = createTestClock({ initialTime: 0 });
  const viewport = createFakeVisualViewport(viewportSnapshot);
  const orientation = createFakeDeviceOrientation(portrait, { clock });
  return { clock, viewport, orientation };
}

test("delivers viewport-first and orientation-first observations with intermediate disagreement", () => {
  const { clock, viewport, orientation } = setup();
  const seen = [];
  orientation.screen.orientation.addEventListener("change", () =>
    seen.push(["orientation", orientation.snapshot(), viewport.snapshot()]),
  );
  viewport.visualViewport.addEventListener("resize", () =>
    seen.push(["viewport", orientation.snapshot(), viewport.snapshot()]),
  );

  orientation.schedule(landscape, 10);
  viewport.queue(
    { ...viewportSnapshot, layoutWidth: 800, layoutHeight: 400, width: 800, height: 400 },
    ["resize"],
  );
  viewport.flush();
  clock.advanceBy(10);
  viewport.queue(viewportSnapshot, ["resize"]);
  orientation.schedule(portrait, 10);
  clock.advanceBy(10);
  viewport.flush();

  assert.deepEqual(
    seen.map(([source]) => source),
    ["viewport", "orientation", "orientation", "viewport"],
  );
  assert.deepEqual(
    seen.map(([, value, size]) => [value.type, size.width, size.height]),
    [
      ["portrait-primary", 800, 400],
      ["landscape-primary", 800, 400],
      ["portrait-primary", 800, 400],
      ["portrait-primary", 400, 800],
    ],
  );
  orientation.dispose();
  viewport.dispose();
});

test("keeps rapid supplied rotations and square viewport observations independent", () => {
  const { clock, viewport, orientation } = setup();
  const seen = [];
  orientation.screen.orientation.addEventListener("change", () =>
    seen.push([orientation.snapshot(), viewport.snapshot().width, viewport.snapshot().height]),
  );
  const square = {
    ...viewportSnapshot,
    layoutWidth: 600,
    layoutHeight: 600,
    width: 600,
    height: 600,
  };
  viewport.observe(square, ["resize"]);
  orientation.schedule(landscape, 5);
  orientation.schedule(portrait, 10);
  clock.advanceBy(10);

  assert.deepEqual(
    seen.map(([value, width, height]) => [value.type, width, height]),
    [
      ["landscape-primary", 600, 600],
      ["portrait-primary", 600, 600],
    ],
  );
  orientation.dispose();
  viewport.dispose();
});

test("keyboard resize can happen with unchanged orientation and listener removal is immediate", () => {
  const { clock, viewport, orientation } = setup();
  const seen = [];
  let removeSecond;
  orientation.screen.orientation.addEventListener("change", () => {
    seen.push("first");
    removeSecond();
  });
  removeSecond = orientation.screen.orientation.addEventListener("change", () =>
    seen.push("second"),
  );
  viewport.observe({ ...viewportSnapshot, height: 460 }, ["resize"]);
  assert.equal(orientation.snapshot().type, portrait.type);
  assert.equal(seen.length, 0);

  orientation.observe(landscape);
  orientation.observe(portrait);
  clock.advanceBy(0);
  assert.deepEqual(seen, ["first", "first"]);
  orientation.dispose();
  viewport.dispose();
});

test("dispose cancels queued orientation work and leaves independent clock work alone", () => {
  const { clock, viewport, orientation } = setup();
  const seen = [];
  orientation.screen.orientation.addEventListener("change", () => seen.push("orientation"));
  clock.setTimeout(() => seen.push("other"), 8);
  orientation.schedule(landscape, 5);
  orientation.schedule(portrait, 12);
  orientation.dispose();
  assert.equal(clock.pendingCount(), 1);
  clock.advanceBy(20);
  assert.deepEqual(seen, ["other"]);
  assert.throws(() => orientation.schedule(landscape, 0), /disposed/);
  viewport.dispose();
});

test("dispose during change delivery deactivates the remaining listeners", () => {
  const { viewport, orientation } = setup();
  const seen = [];
  orientation.screen.orientation.addEventListener("change", () => {
    seen.push("first");
    orientation.dispose();
  });
  orientation.screen.orientation.addEventListener("change", () => seen.push("second"));

  orientation.observe(landscape);

  assert.deepEqual(seen, ["first"]);
  viewport.dispose();
});

test("rejects malformed supplied snapshots without changing or dispatching", () => {
  const { viewport, orientation } = setup();
  const seen = [];
  orientation.screen.orientation.addEventListener("change", () => seen.push("change"));
  for (const value of [
    null,
    {},
    { type: "", angle: 0 },
    { type: "portrait-primary", angle: Infinity },
  ]) {
    assert.throws(() => orientation.observe(value), TypeError);
  }
  assert.deepEqual(orientation.snapshot(), portrait);
  assert.deepEqual(seen, []);
  orientation.dispose();
  viewport.dispose();
});
