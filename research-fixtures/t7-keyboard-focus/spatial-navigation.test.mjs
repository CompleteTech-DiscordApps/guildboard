import assert from "node:assert/strict";
import test from "node:test";
import { nextSpatialObject } from "./spatial-navigation.mjs";

const move = (objects, currentId, direction) => nextSpatialObject(objects, currentId, direction);
const object = (id, x, y, width = 10, height = 10) => ({ id, x, y, width, height });

test("dense grid moves to the adjacent row or column object", () => {
  const grid = [
    object("a", 0, 0), object("b", 20, 0), object("c", 40, 0),
    object("d", 0, 20), object("e", 20, 20), object("f", 40, 20),
    object("g", 0, 40), object("h", 20, 40), object("i", 40, 40),
  ];
  assert.deepEqual(move(grid, "e", "left"), { status: "moved", id: "d" });
  assert.deepEqual(move(grid, "e", "right"), { status: "moved", id: "f" });
  assert.deepEqual(move(grid, "e", "up"), { status: "moved", id: "b" });
  assert.deepEqual(move(grid, "e", "down"), { status: "moved", id: "h" });
});

test("overlapping perpendicular spans outrank a closer diagonal object", () => {
  const scene = [
    object("current", 0, 0, 10, 20),
    object("diagonal", 11, 21, 4, 4),
    object("aligned", 30, 8, 6, 4),
  ];
  assert.deepEqual(move(scene, "current", "right"), { status: "moved", id: "aligned" });
});

test("irregular spacing uses the smallest axis edge gap after overlap", () => {
  const scene = [object("current", 0, 0), object("near", 24, 0), object("far", 50, 0)];
  assert.deepEqual(move(scene, "current", "right"), { status: "moved", id: "near" });
});

test("stable IDs break geometric ties independent of input order", () => {
  const scene = [object("current", 0, 0), object("zeta", 20, 0), object("alpha", 20, 0)];
  assert.deepEqual(move(scene, "current", "right"), { status: "moved", id: "alpha" });
  assert.deepEqual(move([...scene].reverse(), "current", "right"), { status: "moved", id: "alpha" });
});

test("coincident objects do not move between one another", () => {
  const scene = [object("current", 5, 5), object("coincident", 5, 5), object("ahead", 25, 5)];
  assert.deepEqual(move(scene, "current", "right"), { status: "moved", id: "ahead" });
});

test("negative coordinates and all four directions are handled", () => {
  const scene = [object("current", -20, -20), object("left", -40, -20), object("right", 0, -20), object("up", -20, -40), object("down", -20, 0)];
  assert.deepEqual(move(scene, "current", "left"), { status: "moved", id: "left" });
  assert.deepEqual(move(scene, "current", "right"), { status: "moved", id: "right" });
  assert.deepEqual(move(scene, "current", "up"), { status: "moved", id: "up" });
  assert.deepEqual(move(scene, "current", "down"), { status: "moved", id: "down" });
});

test("missing current, empty scene, and no directional candidate are explicit no-move results", () => {
  assert.deepEqual(move([], "gone", "right"), { status: "no-move", reason: "missing-current" });
  assert.deepEqual(move([object("only", 0, 0)], "only", "left"), { status: "no-move", reason: "no-candidate" });
  assert.deepEqual(move([], "anything", "right"), { status: "no-move", reason: "missing-current" });
});

test("removed current target clears navigation instead of selecting from stale bounds", () => {
  const sceneAfterRemoval = [object("next", 20, 0)];
  assert.deepEqual(move(sceneAfterRemoval, "removed", "right"), { status: "no-move", reason: "missing-current" });
});

test("invalid dimensions, IDs, duplicate IDs, direction, and scene fail closed", () => {
  for (const invalid of [
    object("bad", 0, 0, 0, 10), object("bad", 0, 0, 10, -1),
    object("bad", 0, 0, Infinity, 10), object("bad", NaN, 0),
    object("bad", Number.MAX_VALUE, 0, Number.MAX_VALUE, 10),
    { ...object("bad", 0, 0), id: "" },
  ]) {
    assert.deepEqual(move([object("current", 0, 0), invalid], "current", "right"), { status: "no-move", reason: "invalid-scene" });
  }
  assert.deepEqual(move([object("same", 0, 0), object("same", 20, 0)], "same", "right"), { status: "no-move", reason: "invalid-scene" });
  assert.deepEqual(move([object("current", 0, 0)], "current", "sideways"), { status: "no-move", reason: "invalid-scene" });
  assert.deepEqual(move(null, "current", "right"), { status: "no-move", reason: "invalid-scene" });
});

// Manual check: put the same synthetic objects in the outline's reading order
// and compare repeated directional moves with sequential outline navigation.
// Record whether each route reaches the intended spatial neighbor; do not infer
// product or screen-reader acceptance from this helper-only comparison.
