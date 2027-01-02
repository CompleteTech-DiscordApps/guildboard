import assert from "node:assert/strict";
import test from "node:test";
import { findObjectView } from "./find-object-view.mjs";

const viewport = { x: 0, y: 0, width: 100, height: 80 };

function find(bounds, options = {}) {
  return findObjectView({ bounds, viewport, zoom: 1, controls: [], ...options });
}

test("pans the clipped object by the minimum amount at each viewport edge", () => {
  const cases = [
    [{ x: -12, y: 20, width: 30, height: 20 }, { x: 12, y: 0 }],
    [{ x: 82, y: 20, width: 30, height: 20 }, { x: -12, y: 0 }],
    [{ x: 30, y: -9, width: 30, height: 20 }, { x: 0, y: 9 }],
    [{ x: 30, y: 69, width: 30, height: 20 }, { x: 0, y: -9 }],
  ];

  for (const [bounds, pan] of cases) {
    const result = find(bounds);
    assert.equal(result.state, "panned");
    assert.deepEqual(result.pan, pan);
    assert.equal(result.focus, "invoker");
    assert.equal(result.description, "Focused object brought into view.");
  }
});

test("converts screen movement to scene pan at the current zoom", () => {
  const result = find(
    { x: -20, y: 10, width: 30, height: 20 },
    { zoom: 2 },
  );

  assert.deepEqual(result.pan, { x: 10, y: 0 });
  assert.equal(result.motion, "animated");
});

test("pans horizontal, vertical, and point bounds with zero dimensions", () => {
  const cases = [
    [{ x: -10, y: 20, width: 30, height: 0 }, { x: 10, y: 0 }],
    [{ x: 20, y: -10, width: 0, height: 30 }, { x: 0, y: 10 }],
    [{ x: -5, y: -5, width: 0, height: 0 }, { x: 5, y: 5 }],
  ];

  for (const [bounds, pan] of cases) {
    const result = find(bounds);
    assert.equal(result.state, "panned");
    assert.deepEqual(result.pan, pan);
  }
});

test("chooses the shortest pan that clears an obstructed control area", () => {
  const result = find(
    { x: 30, y: 15, width: 30, height: 20 },
    { controls: [{ x: 0, y: 0, width: 100, height: 20 }] },
  );

  assert.equal(result.state, "panned");
  assert.deepEqual(result.pan, { x: 0, y: 5 });
});

test("leaves a visible, unobstructed object in place", () => {
  const result = find({ x: 20, y: 15, width: 30, height: 20 });

  assert.equal(result.state, "visible");
  assert.deepEqual(result.pan, { x: 0, y: 0 });
  assert.equal(result.description, "Focused object is already in view.");
});

test("reports an object that cannot fit without exposing scene details", () => {
  const result = find({ x: 10, y: 10, width: 101, height: 20 });

  assert.equal(result.state, "too-large");
  assert.deepEqual(result.pan, { x: 0, y: 0 });
  assert.equal(result.description, "Focused object cannot fit in the available view.");
});

test("reports an absent or disappeared object and keeps focus on the invoker", () => {
  for (const bounds of [null, undefined]) {
    const result = find(bounds);
    assert.equal(result.state, "absent");
    assert.deepEqual(result.pan, { x: 0, y: 0 });
    assert.equal(result.focus, "invoker");
    assert.equal(result.description, "Focused object is no longer available.");
  }
});

test("turns motion off when reduced motion is requested", () => {
  const result = find(
    { x: -10, y: 20, width: 30, height: 20 },
    { reducedMotion: true },
  );

  assert.equal(result.motion, "instant");
  assert.deepEqual(result.pan, { x: 10, y: 0 });
});

test("reports impossible obstruction layouts and rejects invalid geometry", () => {
  const blocked = find(
    { x: 35, y: 25, width: 30, height: 20 },
    { controls: [{ x: 0, y: 0, width: 100, height: 80 }] },
  );
  assert.equal(blocked.state, "too-large");
  assert.equal(blocked.description, "Focused object cannot fit in the available view.");

  assert.throws(() => find({ x: 0, y: 0, width: -1, height: 2 }), /bounds/);
  assert.throws(
    () => find({ x: 0, y: 0, width: 1, height: 2 }, { viewport: { ...viewport, width: 0 } }),
    /viewport.*positive dimensions/,
  );
  assert.throws(() => find({ x: 0, y: 0, width: 1, height: 2 }, { zoom: 0 }), /zoom/);
});
