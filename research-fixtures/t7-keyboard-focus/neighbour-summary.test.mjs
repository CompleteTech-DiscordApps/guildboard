import assert from "node:assert/strict";
import test from "node:test";
import { nextSpatialObject } from "./spatial-navigation.mjs";
import { previewSpatialDestinations } from "./neighbour-summary.mjs";

const object = (id, label, x, y, width = 10, height = 10) => ({ id, label, x, y, width, height });
const directions = ["left", "right", "up", "down"];
const emptyPreview = { left: null, right: null, up: null, down: null };

const describe = (item) => {
  const label = typeof item.label === "string" && item.label.trim()
    ? item.label.trim().replace(/\s+/gu, " ")
    : "Untitled item";
  return `${label} at (${item.x}, ${item.y})`;
};

test("previews exactly the destinations selected by spatial navigation for every direction", () => {
  const outline = [
    object("current-id", "Current", 0, 0, 10, 20),
    object("diagonal-id", "Diagonal", 11, 21, 4, 4),
    object("right-id", "Right note", 30, 8, 6, 4),
    object("left-id", "Left note", -25, 8, 6, 4),
    object("up-id", "Above", 2, -24, 5, 5),
    object("down-id", "Below", 2, 30, 5, 5),
  ];
  const preview = previewSpatialDestinations({ authorized: true, outline, currentId: "current-id" });

  for (const direction of directions) {
    const result = nextSpatialObject(outline, "current-id", direction);
    assert.equal(result.status, "moved");
    assert.equal(preview[direction], describe(outline.find(({ id }) => id === result.id)));
  }
});

test("duplicate and absent labels remain distinguishable without exposing identifiers", () => {
  const outline = [
    object("private-current-key", "Current", 0, 0),
    object("private-alpha-key", "Same name", 20, 0),
    object("private-beta-key", "Same name", 40, 0),
    object("private-untitled-key", undefined, 0, 20),
  ];
  const preview = previewSpatialDestinations({ authorized: true, outline, currentId: "private-current-key" });

  assert.equal(preview.right, "Same name at (20, 0)");
  assert.equal(preview.down, "Untitled item at (0, 20)");
  assert.notEqual(preview.right, "Same name at (40, 0)");
  for (const identifier of ["private-current-key", "private-alpha-key", "private-beta-key", "private-untitled-key"]) {
    assert.ok(!Object.values(preview).some((description) => description?.includes(identifier)));
  }
});

test("equal-distance ties follow the mover with shuffled geometry input", () => {
  const outline = [
    object("current", "Current", 0, 0),
    object("z-key", "Zed", 20, 0),
    object("a-key", "Alpha", 20, 0),
    object("lower-key", "Lower", 0, 20),
    object("upper-key", "Upper", 0, -20),
    object("left-key", "Left", -20, 0),
  ];
  const shuffled = [outline[4], outline[2], outline[0], outline[5], outline[1], outline[3]];
  const original = previewSpatialDestinations({ authorized: true, outline, currentId: "current" });
  const reordered = previewSpatialDestinations({ authorized: true, outline: shuffled, currentId: "current" });

  assert.deepEqual(reordered, original);
  assert.equal(original.right, "Alpha at (20, 0)");
});

test("long Unicode labels are safely bounded without splitting surrogate pairs", () => {
  const longLabel = "界🙂e\u0301".repeat(200);
  const outline = [object("current", "Current", 0, 0), object("target-secret-id", longLabel, 20, 0)];
  const preview = previewSpatialDestinations({ authorized: true, outline, currentId: "current" });

  assert.ok(preview.right.length <= 120);
  assert.ok(preview.right.endsWith("… at (20, 0)"));
  assert.doesNotMatch(preview.right, /\uD800|\uDC00/u);
  assert.ok(!preview.right.includes("target-secret-id"));
});

test("missing current item and lost access clear every description", () => {
  const outline = [object("current", "Current", 0, 0), object("right-id", "Private label", 20, 0)];
  const first = previewSpatialDestinations({ authorized: true, outline, currentId: "current" });
  assert.equal(first.right, "Private label at (20, 0)");

  assert.deepEqual(previewSpatialDestinations({ authorized: false, outline, currentId: "current" }), emptyPreview);
  assert.deepEqual(previewSpatialDestinations({ authorized: true, outline: outline.slice(1), currentId: "current" }), emptyPreview);
  assert.deepEqual(previewSpatialDestinations({ authorized: true, outline, currentId: "removed" }), emptyPreview);
});

test("no neighbours and malformed or unauthorized snapshots produce no descriptions", () => {
  assert.deepEqual(previewSpatialDestinations({ authorized: true, outline: [object("only", "Only", 0, 0)], currentId: "only" }), emptyPreview);
  assert.deepEqual(previewSpatialDestinations({ authorized: true, outline: null, currentId: "only" }), emptyPreview);
  assert.deepEqual(previewSpatialDestinations({ authorized: "yes", outline: [object("only", "Only", 0, 0)], currentId: "only" }), emptyPreview);
});

test("projection does not mutate the authorized outline or its literal labels", () => {
  const outline = Object.freeze([
    Object.freeze(object("current", "Current", 0, 0)),
    Object.freeze(object("target", "Keep this label", 20, 0)),
  ]);
  const before = structuredClone(outline);

  previewSpatialDestinations({ authorized: true, outline, currentId: "current" });
  assert.deepEqual(outline, before);
});
