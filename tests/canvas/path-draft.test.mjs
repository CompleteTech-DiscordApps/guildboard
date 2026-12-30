import assert from "node:assert/strict";
import test from "node:test";
import { validateElementV1 } from "@guildboard/contracts/element";
import { createPathDraft } from "./path-draft.mjs";

const ID = "12345678-1234-1234-1234-123456789abc";

function template(type = "freedraw") {
  return {
    schemaVersion: 1,
    id: ID,
    elementRevision: "1",
    type,
    x: 0,
    y: 0,
    width: 0,
    height: 0,
    angle: 0,
    strokeColor: "#112233",
    backgroundColor: "transparent",
    strokeWidth: 2,
    opacity: 75,
    index: "a0",
    groupIds: [],
    isDeleted: false,
    link: null,
    locked: false,
    boundTextId: null,
    ...(type === "arrow" ? { startBinding: null, endBinding: null, elbowed: false } : {}),
    points: [[0, 0], [1, 1]],
  };
}

test("creates validated freehand, line and unbound arrow previews from identity/style templates", () => {
  for (const type of ["freedraw", "line", "arrow"]) {
    const result = createPathDraft([[8, -3], [2, 5], [6, 1]], template(type));
    assert.equal(result.ok, true, type);
    assert.equal(validateElementV1(result.element), true, type);
    assert.equal(result.element.type, type);
    assert.equal(result.element.x, 2);
    assert.equal(result.element.y, -3);
    assert.equal(result.element.width, 6);
    assert.equal(result.element.height, 8);
    assert.deepEqual(result.element.points, [[6, 0], [0, 8], [4, 4]]);
    assert.equal(result.element.strokeColor, "#112233");
    assert.equal(result.element.id, ID);
    if (type === "arrow") {
      assert.equal(result.element.startBinding, null);
      assert.equal(result.element.endBinding, null);
      assert.equal(result.element.elbowed, false);
    }
  }
});

test("preserves path order for reversed and repeated points and reconstructs world positions", () => {
  const samples = [[9, 4], [2, -3], [2, -3], [7, 0]];
  const result = createPathDraft(samples, template("line"));
  assert.equal(result.ok, true);
  assert.deepEqual(result.element.points, [[7, 7], [0, 0], [0, 0], [5, 3]]);
  assert.deepEqual(
    result.element.points.map(([x, y]) => [x + result.element.x, y + result.element.y]),
    samples,
  );
  const reversed = createPathDraft([...samples].reverse(), template("line"));
  assert.equal(reversed.ok, true);
  assert.deepEqual(reversed.element.points, [[5, 3], [0, 0], [0, 0], [7, 7]]);
});

test("uses sampled board-space direction when the template has a rotation", () => {
  const samples = [[0, 0], [10, 0]];
  const rotatedTemplate = { ...template("line"), angle: Math.PI / 2 };
  const result = createPathDraft(samples, rotatedTemplate);

  assert.equal(result.ok, true);
  assert.equal(result.element.angle, 0);
  assert.deepEqual(result.element.points, [[0, 0], [10, 0]]);
  assert.deepEqual(
    result.element.points.map(([x, y]) => [x + result.element.x, y + result.element.y]),
    samples,
  );
});

test("does not mutate caller samples or template", () => {
  const samples = [[-5, 9], [3, -4]];
  const identity = template("arrow");
  const beforeSamples = structuredClone(samples);
  const beforeTemplate = structuredClone(identity);
  const result = createPathDraft(samples, identity);
  assert.equal(result.ok, true);
  assert.deepEqual(samples, beforeSamples);
  assert.deepEqual(identity, beforeTemplate);
});

test("returns no candidate for cancellation and too few points", () => {
  assert.deepEqual(createPathDraft([[0, 0], [1, 1]], template(), { cancelled: true }), {
    ok: false,
    code: "CANCELLED",
  });
  for (const samples of [[], [[1, 2]]]) {
    assert.deepEqual(createPathDraft(samples, template()), { ok: false, code: "TOO_FEW_POINTS" });
  }
});

test("rejects malformed coordinates and extents outside canonical bounds without partial output", () => {
  for (const samples of [
    [[0, 0], [Infinity, 1]],
    [[0, 0], [1, Number.NaN]],
    [[-1_000_001, 0], [0, 1]],
    [[-1_000_000, 0], [1_000_000, 1]],
  ]) {
    const result = createPathDraft(samples, template());
    assert.equal(result.ok, false);
    assert.equal("element" in result, false);
    assert.equal(result.code, "COORDINATE_OUT_OF_RANGE");
  }
});

test("enforces the canonical points ceiling before building a candidate", () => {
  const samples = Array.from({ length: 1025 }, (_, index) => [index, index]);
  const result = createPathDraft(samples, template());
  assert.deepEqual(result, { ok: false, code: "TOO_MANY_POINTS" });
  assert.equal("element" in result, false);
});

test("rejects invalid templates and unsupported path types without partial output", () => {
  const samples = [[0, 0], [1, 1]];
  for (const candidate of [
    { ...template(), id: "not-a-uuid" },
    { ...template(), type: "rectangle" },
    { ...template("arrow"), startBinding: { elementId: ID } },
  ]) {
    const result = createPathDraft(samples, candidate);
    assert.equal(result.ok, false);
    assert.equal("element" in result, false);
  }
});
