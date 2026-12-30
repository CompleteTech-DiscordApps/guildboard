import assert from "node:assert/strict";
import test from "node:test";
import { distributeSelection } from "./distribute.mjs";

function shape(id, x, y, width, height, extra = {}) {
  return {
    id,
    type: "rectangle",
    x,
    y,
    width,
    height,
    angle: 0,
    index: `index-${id}`,
    revision: 1,
    isDeleted: false,
    ...extra,
  };
}

test("horizontal spacing keeps outer edges and gives unequal shapes equal gaps", () => {
  const scene = [
    shape("a", 0, 4, 20, 8),
    shape("b", 29, 9, 10, 12),
    shape("c", 62, 15, 30, 16),
    shape("other", 8, 40, 7, 7),
  ];
  const result = distributeSelection(scene, ["c", "a", "b"], "horizontal");
  assert.equal(result.ok, true);
  assert.deepEqual(result.elements.map(({ id, x, y, width, height, index, revision }) =>
    ({ id, x, y, width, height, index, revision })), [
    { id: "a", x: 0, y: 4, width: 20, height: 8, index: "index-a", revision: 1 },
    { id: "b", x: 36, y: 9, width: 10, height: 12, index: "index-b", revision: 1 },
    { id: "c", x: 62, y: 15, width: 30, height: 16, index: "index-c", revision: 1 },
    { id: "other", x: 8, y: 40, width: 7, height: 7, index: "index-other", revision: 1 },
  ]);
});

test("vertical spacing uses scene order for positional ties, independent of selection order", () => {
  const scene = [
    shape("b", 2, 0, 8, 20),
    shape("a", 2, 0, 8, 10),
    shape("c", 2, 50, 8, 10),
  ];
  const forward = distributeSelection(scene, ["b", "a", "c"], "vertical");
  const reversed = distributeSelection(scene, ["c", "a", "b"], "vertical");
  assert.equal(forward.ok, true);
  assert.deepEqual(reversed, forward);
  assert.deepEqual(forward.elements.map(({ id, y }) => [id, y]), [
    ["b", 0], ["a", 30], ["c", 50],
  ]);
});

test("overlapping inputs are redistributed when they fit; insufficient room refuses all", () => {
  const overlapping = [
    shape("a", 0, 0, 25, 10),
    shape("b", 10, 0, 5, 10),
    shape("c", 30, 0, 10, 10),
  ];
  const fitted = distributeSelection(overlapping, ["a", "b", "c"], "horizontal");
  assert.equal(fitted.ok, true);
  assert.deepEqual(fitted.elements.map(({ id, x }) => [id, x]), [["a", 0], ["b", 25], ["c", 30]]);

  const crowded = [
    shape("a", 0, 0, 40, 10),
    shape("b", 20, 0, 20, 10),
    shape("c", 50, 0, 20, 10),
  ];
  const before = structuredClone(crowded);
  const refused = distributeSelection(crowded, ["a", "b", "c"], "horizontal");
  assert.deepEqual(refused, { ok: false, reason: "insufficient-space" });
  assert.deepEqual(crowded, before);
});

test("duplicate and missing selected IDs refuse the whole preview", () => {
  const scene = [shape("a", 0, 0, 10, 10), shape("b", 20, 0, 10, 10), shape("c", 50, 0, 10, 10)];
  for (const ids of [["a", "a", "c"], ["a", "missing", "c"]]) {
    const result = distributeSelection(scene, ids, "horizontal");
    assert.equal(result.ok, false);
    assert.equal("elements" in result, false);
  }
  for (const malformedScene of [
    [...scene, shape("a", 80, 0, 10, 10)],
    [...scene, { type: "rectangle", x: 80, y: 0, width: 10, height: 10 }],
  ]) {
    const result = distributeSelection(malformedScene, ["a", "b", "c"], "horizontal");
    assert.equal(result.ok, false);
    assert.equal("elements" in result, false);
  }
});

test("deleted selected elements and invalid unselected scene members refuse before preview", () => {
  const scene = [shape("a", 0, 0, 10, 10), shape("b", 20, 0, 10, 10), shape("c", 50, 0, 10, 10)];
  const deleted = scene.map((item) => item.id === "b" ? { ...item, isDeleted: true } : item);
  const malformed = [...scene, shape("bad", 1, 1, Number.NaN, 2)];
  for (const candidate of [deleted, malformed]) {
    const result = distributeSelection(candidate, ["a", "b", "c"], "horizontal");
    assert.equal(result.ok, false);
    assert.equal("elements" in result, false);
  }
});

test("a selected outer edge beyond supplied bounds refuses the layout without mutating the scene", () => {
  const scene = [shape("a", 0, 0, 10, 10), shape("b", 35, 0, 10, 10), shape("c", 80, 0, 10, 10)];
  const before = structuredClone(scene);
  const result = distributeSelection(scene, ["a", "b", "c"], "horizontal", { min: 0, max: 85 });
  assert.equal(result.ok, false);
  assert.equal("elements" in result, false);
  assert.deepEqual(scene, before);
});

test("groups and bindings are rejected as a unit", () => {
  const base = [shape("a", 0, 0, 10, 10), shape("b", 20, 0, 10, 10), shape("c", 50, 0, 10, 10)];
  for (const extra of [
    { groupIds: ["group-1"] },
    { startBinding: { elementId: "target" } },
    { boundTextId: "sticky-text" },
    { containerId: "sticky-rectangle" },
    { boundElements: [{ id: "sticky-text", type: "text" }] },
  ]) {
    const scene = base.map((item) => item.id === "b" ? { ...item, ...extra } : item);
    const before = structuredClone(scene);
    const result = distributeSelection(scene, ["a", "b", "c"], "horizontal");
    assert.equal(result.ok, false);
    assert.equal("elements" in result, false);
    assert.deepEqual(scene, before);
  }
});
