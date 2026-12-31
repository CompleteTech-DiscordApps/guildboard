import assert from "node:assert/strict";
import test from "node:test";
import { analyzeSpatialReachability, MAX_SCENE_OBJECTS } from "./spatial-reachability.mjs";
import { nextSpatialObject } from "./spatial-navigation.mjs";

const object = (id, x, y, width = 10, height = 10) => ({ id, x, y, width, height });

function replay(scene, startId, route) {
  let currentId = startId;
  for (const direction of route) {
    const next = nextSpatialObject(scene, currentId, direction);
    assert.equal(next.status, "moved", `route should move ${direction} from ${currentId}`);
    currentId = next.id;
  }
  return currentId;
}

test("reports deterministic shortest routes, unreachable objects, and objects without a return path", () => {
  const scene = [
    object("start", 0, 0), object("right", 20, 0), object("below", 0, 20),
    object("target", 20, 20), object("z-island-a", 20, 20), object("z-island-b", 20, 20),
  ];
  const result = analyzeSpatialReachability(scene, "start");

  assert.deepEqual(result, {
    status: "ok",
    reachable: [
      { id: "below", directions: ["down"] },
      { id: "right", directions: ["right"] },
      { id: "start", directions: [] },
      { id: "target", directions: ["right", "down"] },
    ],
    unreachable: ["z-island-a", "z-island-b"],
    noReturnPath: [],
  });
  for (const entry of result.reachable) assert.equal(replay(scene, "start", entry.directions), entry.id);
});

test("detects a one-way spatial jump and does not infer reverse movement", () => {
  const scene = [
    object("start", 0, 30, 10, 10),
    object("jump", 0, 30, 20, 10),
    object("return-trap", 0, 30, 2, 10),
    object("side", 20, 20, 10, 20),
  ];
  const result = analyzeSpatialReachability(scene, "start");

  assert.equal(replay(scene, "start", ["right"]), "jump");
  assert.deepEqual(result.reachable.find(({ id }) => id === "jump"), { id: "jump", directions: ["right"] });
  assert.deepEqual(result.noReturnPath, ["jump", "return-trap", "side"]);
  for (const entry of result.reachable) assert.equal(replay(scene, "start", entry.directions), entry.id);
});

test("coincident centers have no edge between them and overlapping rectangles remain navigable", () => {
  const scene = [
    object("start", 0, 0, 20, 20),
    object("coincident", 0, 0, 20, 20),
    object("overlap", 15, 5, 20, 20),
  ];
  const result = analyzeSpatialReachability(scene, "start");
  const coincidentPair = scene.slice(0, 2);

  for (const direction of ["left", "right", "up", "down"]) {
    assert.deepEqual(nextSpatialObject(coincidentPair, "start", direction), { status: "no-move", reason: "no-candidate" });
  }
  assert.equal(replay(scene, "start", result.reachable.find(({ id }) => id === "overlap").directions), "overlap");
  for (const entry of result.reachable) assert.equal(replay(scene, "start", entry.directions), entry.id);
});

test("shuffled input preserves sorted results and shortest tie-breaking", () => {
  const scene = [
    object("start", 0, 0), object("z-right", 20, 0), object("a-right", 20, 0), object("down", 0, 20),
  ];
  const expected = analyzeSpatialReachability(scene, "start");
  const shuffled = analyzeSpatialReachability([scene[3], scene[2], scene[0], scene[1]], "start");

  assert.deepEqual(shuffled, expected);
  assert.deepEqual(expected.reachable.find(({ id }) => id === "a-right").directions, ["right"]);
  for (const entry of shuffled.reachable) assert.equal(replay([scene[3], scene[2], scene[0], scene[1]], "start", entry.directions), entry.id);
});

test("rejects oversized and malformed scenes before graph construction", () => {
  const tooLarge = Array.from({ length: MAX_SCENE_OBJECTS + 1 }, (_, index) => object(`id-${index}`, index * 20, 0));
  assert.deepEqual(analyzeSpatialReachability(tooLarge, "id-0"), { status: "invalid-scene", reason: "scene-too-large" });
  assert.deepEqual(analyzeSpatialReachability(null, "start"), { status: "invalid-scene", reason: "invalid-input" });
  assert.deepEqual(analyzeSpatialReachability([object("start", 0, 0), object("start", 20, 0)], "start"), { status: "invalid-scene", reason: "duplicate-id" });
  assert.deepEqual(analyzeSpatialReachability([object("start", 0, 0, 0, 10)], "start"), { status: "invalid-scene", reason: "invalid-object" });
  assert.deepEqual(analyzeSpatialReachability([object("other", 0, 0)], "start"), { status: "invalid-scene", reason: "missing-start" });
});

test("reports no labels, coordinates, or hidden fields", () => {
  const scene = [
    { ...object("private-start-id", 0, 0), label: "sensitive start", hiddenNote: "private content" },
    { ...object("private-target-id", 20, 0), label: "sensitive target", hiddenNote: "private content" },
  ];
  const serialized = JSON.stringify(analyzeSpatialReachability(scene, "private-start-id"));

  assert.doesNotMatch(serialized, /sensitive|hiddenNote|private content|20/u);
  assert.match(serialized, /private-target-id/u);
});
