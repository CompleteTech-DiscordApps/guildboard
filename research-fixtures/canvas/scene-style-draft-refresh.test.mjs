import assert from "node:assert/strict";
import test from "node:test";
import { previewSelectionStyleDraftRefresh } from "./scene-style-draft-refresh.mjs";

const id = (tail) => `00000000-0000-4000-8000-${tail.padStart(12, "0")}`;
const element = (tail, fields = {}) => ({
  id: id(tail),
  type: "rectangle",
  isDeleted: false,
  strokeColor: "#000000",
  backgroundColor: "transparent",
  opacity: 100,
  strokeWidth: 1,
  x: Number(tail),
  custom: { tags: ["keep"] },
  ...fields,
});

const original = [
  element("1", { strokeColor: "#112233", x: 1 }),
  element("2", { strokeColor: "#223344", x: 2 }),
  element("3", { strokeColor: "#334455", x: 3 }),
];
const request = (latestScene, fields = {}) => ({
  originalScene: original,
  latestScene,
  selectedIds: [id("1"), id("2"), id("3")],
  property: "strokeColor",
  value: "#abcdef",
  ...fields,
});

test("refreshes reordered accepted scenes by stable ID and keeps unrelated latest edits", () => {
  const latest = [
    element("3", { strokeColor: "#334455", x: 30, opacity: 40 }),
    element("1", { strokeColor: "#112233", x: 10, backgroundColor: "#fedcba" }),
    element("2", { strokeColor: "#223344", x: 20, strokeWidth: 8 }),
  ];
  const result = previewSelectionStyleDraftRefresh(request(latest));
  assert.equal(result.ok, true);
  assert.deepEqual(result.changedIds, [id("1"), id("2"), id("3")]);
  assert.deepEqual(result.scene.map((item) => item.id), latest.map((item) => item.id));
  assert.deepEqual(result.scene.map((item) => item.strokeColor), ["#abcdef", "#abcdef", "#abcdef"]);
  assert.equal(result.scene[1].x, 10);
  assert.equal(result.scene[1].backgroundColor, "#fedcba");
  assert.equal(result.scene[2].strokeWidth, 8);
  assert.equal(result.scene[0].opacity, 40);
});

test("reports already satisfied values and applies the remaining selection", () => {
  const latest = [
    element("1", { strokeColor: "#abcdef" }),
    element("2", { strokeColor: "#223344", x: 22 }),
    element("3", { strokeColor: "#abcdef", opacity: 0 }),
  ];
  const result = previewSelectionStyleDraftRefresh(request(latest));
  assert.equal(result.ok, true);
  assert.deepEqual(result.satisfiedIds, [id("1"), id("3")]);
  assert.deepEqual(result.changedIds, [id("2")]);
  assert.equal(result.scene[1].strokeColor, "#abcdef");
  assert.equal(result.scene[1].x, 22);
});

test("flags competing edits and preserves their latest values in the preview", () => {
  const latest = [
    element("1", { strokeColor: "#112233" }),
    element("2", { strokeColor: "#ff0000", x: 99 }),
    element("3", { strokeColor: "#abcdef" }),
  ];
  const result = previewSelectionStyleDraftRefresh(request(latest));
  assert.equal(result.ok, false);
  assert.equal(result.reason, "OVERLAPPING_EDIT");
  assert.deepEqual(result.conflictingIds, [id("2")]);
  assert.deepEqual(result.changedIds, [id("1")]);
  assert.deepEqual(result.satisfiedIds, [id("3")]);
  assert.equal(result.scene[0].strokeColor, "#abcdef");
  assert.equal(result.scene[1].strokeColor, "#ff0000");
  assert.equal(result.scene[1].x, 99);
  assert.equal(result.scene[2].strokeColor, "#abcdef");
});

test("reports missing and deleted targets before returning any whole-selection scene", () => {
  const latest = [element("1"), element("2", { isDeleted: true })];
  const result = previewSelectionStyleDraftRefresh(request(latest));
  assert.equal(result.ok, false);
  assert.equal(result.reason, "TARGET_UNAVAILABLE");
  assert.deepEqual(result.missingIds, [id("3")]);
  assert.deepEqual(result.deletedIds, [id("2")]);
  assert.equal(Object.hasOwn(result, "scene"), false);
});

test("rejects selection scope replacement instead of applying the draft to new targets", () => {
  const latest = [element("1"), element("2"), element("4")];
  const result = previewSelectionStyleDraftRefresh(request(latest, {
    currentSelectedIds: [id("1"), id("2"), id("4")],
  }));
  assert.equal(result.ok, false);
  assert.equal(result.reason, "SCOPE_CHANGED");
  assert.equal(Object.hasOwn(result, "scene"), false);
});

test("does not mutate frozen source data and returns a deeply detached preview", () => {
  const freeze = (value) => {
    if (value && typeof value === "object" && !Object.isFrozen(value)) {
      Object.freeze(value);
      for (const child of Object.values(value)) freeze(child);
    }
    return value;
  };
  const before = structuredClone(original);
  const latest = freeze([
    element("1", { strokeColor: "#112233", custom: { tags: ["latest"] } }),
    element("2", { strokeColor: "#223344" }),
    element("3", { strokeColor: "#334455" }),
  ]);
  const originalFrozen = freeze(structuredClone(original));
  const result = previewSelectionStyleDraftRefresh({ ...request(latest), originalScene: originalFrozen });
  assert.deepEqual(originalFrozen, before);
  assert.equal(result.scene === latest, false);
  assert.equal(result.scene[0] === latest[0], false);
  assert.equal(result.scene[0].custom === latest[0].custom, false);
  assert.equal(result.scene[0].custom.tags === latest[0].custom.tags, false);
  assert.deepEqual(latest[0].custom.tags, ["latest"]);
  result.scene[0].custom.tags.push("preview-only");
  assert.deepEqual(latest[0].custom.tags, ["latest"]);
});

test("enforces the bounded synthetic scene and selection sizes", () => {
  assert.throws(() => previewSelectionStyleDraftRefresh(request(Array(501).fill(element("1")))), RangeError);
  assert.throws(() => previewSelectionStyleDraftRefresh(request([element("1")], {
    selectedIds: Array(101).fill(id("1")),
  })), RangeError);
});
