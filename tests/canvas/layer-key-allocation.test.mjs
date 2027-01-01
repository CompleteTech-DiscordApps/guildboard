import assert from "node:assert/strict";
import { test } from "node:test";
import { allocateLayerKeys } from "./layer-key-allocation.mjs";

// The fixture has already loaded the real contract source under Node 24.
const { ELEMENT_LIMITS_V1, validateElementSceneV1, validateElementV1 } =
  await import("../../packages/contracts/src/element.ts");

const limit = ELEMENT_LIMITS_V1.index;
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const element = (n, index, fields = {}) => ({
  schemaVersion: 1,
  id: id(n),
  elementRevision: String(n),
  type: "rectangle",
  x: n,
  y: 0,
  width: 10,
  height: 20,
  angle: 0,
  strokeColor: "#112233",
  backgroundColor: "transparent",
  strokeWidth: 1,
  opacity: 100,
  index,
  groupIds: [],
  isDeleted: false,
  link: null,
  locked: false,
  boundTextId: null,
  ...fields,
});

function refuse(scene, movingIds, gap, reason) {
  const before = structuredClone({ scene, movingIds, gap });
  assert.deepEqual(allocateLayerKeys(scene, movingIds, gap), { ok: false, reason });
  assert.deepEqual({ scene, movingIds, gap }, before);
}

// Move IDs with splice, without calculating or comparing any fractional keys.
function checkMove(scene, movingIds, position) {
  const expected = scene.filter((e) => !e.isDeleted).map((e) => e.id);
  const block = [];
  for (let i = expected.length - 1; i >= 0; i--) {
    if (movingIds.includes(expected[i])) block.unshift(...expected.splice(i, 1));
  }
  const gap = { leftId: expected[position - 1] ?? null, rightId: expected[position] ?? null };
  expected.splice(position, 0, ...block);

  const before = structuredClone({ scene, movingIds, gap });
  const result = allocateLayerKeys(scene, movingIds, gap);
  assert.deepEqual({ scene, movingIds, gap }, before);
  assert.equal(result.ok, true, result.reason);
  assert.deepEqual(
    result.keys.map((entry) => entry.id),
    block,
  );

  const updates = new Map(result.keys.map(({ id, index }) => [id, index]));
  const candidate = scene.map((e) => {
    if (!updates.has(e.id)) return e;
    const updated = { ...e, index: updates.get(e.id) };
    assert.ok(validateElementV1(updated));
    assert.ok(updated.index.length <= limit);
    return updated;
  });
  assert.ok(validateElementSceneV1(candidate));
  const sorted = candidate
    .filter((e) => !e.isDeleted)
    .sort((a, b) => (a.index < b.index ? -1 : a.index > b.index ? 1 : 0));
  assert.deepEqual(
    sorted.map((e) => e.id),
    expected,
  );
  for (let i = 1; i < sorted.length; i++) assert.ok(sorted[i - 1].index < sorted[i].index);
  for (let i = 0; i < scene.length; i++) {
    if (!movingIds.includes(scene[i].id)) assert.deepEqual(candidate[i], before.scene[i]);
  }
  return result.keys.map((entry) => entry.index);
}

test("inserts at both ends and preserves display order across a discontiguous selection", () => {
  const scene = [
    element(5, "Zz"),
    element(4, "a0", { groupIds: [id(12)], boundTextId: id(2) }),
    element(3, "a1"),
    element(2, "a2", { type: "text", text: "note", containerId: id(4) }),
    element(1, "az"),
  ];
  checkMove(scene, [id(2), id(4)], 0);
  checkMove(scene, [id(2), id(4)], 3);
  assert.deepEqual(checkMove(scene, [id(2), id(4)], 1), checkMove(scene, [id(4), id(2)], 1));
});

test("fits a block between adjacent prefixes and across integer length transitions", () => {
  for (const [left, right] of [
    ["a0", "a01"],
    ["a0V", "a0V001"],
    ["Yzz", "Z0"],
    ["Zz", "a0"],
    ["az", "b00"],
    ["bzz", "c000"],
    ["a9", "aA"],
    ["aZ", "aa"],
  ]) {
    const scene = [element(1, "X000"), element(2, left), element(3, right), element(4, "d0000")];
    checkMove(scene, [id(4), id(1)], 1);
  }
});

test("keeps mandatory integer zeroes when the only free key is the next integer", () => {
  for (const [previous, integer] of [
    ["A", "B" + "0".repeat(25)],
    ["Y", "Z0"],
    ["Z", "a0"],
    ["a", "b00"],
    ["b", "c000"],
    ["y", "z" + "0".repeat(26)],
  ]) {
    const scene = [
      element(1, previous.padEnd(limit, "z")),
      element(2, integer.padEnd(limit - 1, "0") + "1"),
      element(3, "z".repeat(limit)),
    ];
    assert.deepEqual(checkMove(scene, [id(3)], 1), [integer]);
  }
});

test("uses every last available key or refuses the whole block without a partial result", () => {
  const prefix = "a0".padEnd(limit - 1, "0");
  const scene = [element(1, "a0"), element(2, prefix + "3"), element(3, "a1"), element(4, "a2")];
  assert.deepEqual(checkMove(scene, [id(3), id(4)], 1), [prefix + "1", prefix + "2"]);
  const gap = { leftId: id(1), rightId: id(2) };
  const narrow = scene.with(1, element(2, prefix + "2"));
  refuse(narrow, [id(3), id(4)], gap, "exhausted");
  refuse(scene.with(1, element(2, prefix + "1")), [id(3)], gap, "exhausted");
  refuse(scene.with(0, element(1, prefix + "2")), [id(4)], gap, "exhausted");
});

test("fills a complete final digit in ASCII order without extending past the limit", () => {
  const digits = [..."0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz"];
  const prefix = "a0".padEnd(limit - 2, "0");
  const block = digits.map((digit, i) => element(i + 3, "b0" + digit));
  const scene = [element(1, "a0"), element(2, prefix + "1"), ...block];
  const moving = block.map((e) => e.id);
  assert.deepEqual(
    checkMove(scene, moving.slice(1), 1),
    digits.slice(1).map((digit) => prefix + "0" + digit),
  );
  refuse(scene, moving, { leftId: id(1), rightId: id(2) }, "exhausted");
});

test("respects the reserved minimum integer and the maximum full-width key", () => {
  const bottom = "A".padEnd(limit - 1, "0");
  const top = "z".repeat(limit - 1);
  const first = [element(1, bottom + "2"), element(2, "a0")];
  const last = [element(1, "a0"), element(2, top + "y")];
  assert.deepEqual(checkMove(first, [id(2)], 0), [bottom + "1"]);
  assert.deepEqual(checkMove(last, [id(1)], 1), [top + "z"]);
  const beforeFirst = { leftId: null, rightId: id(1) };
  const afterLast = { leftId: id(2), rightId: null };
  refuse([element(1, bottom + "1"), first[1]], [id(2)], beforeFirst, "exhausted");
  refuse([last[0], element(2, top + "z")], [id(1)], afterLast, "exhausted");
});

test("tombstones stay untouched, cannot move and never serve as gap anchors", () => {
  const scene = [
    element(1, "a0"),
    element(2, "b00", { isDeleted: true }),
    element(3, "a1"),
    element(4, "a2"),
  ];
  checkMove(scene, [id(4)], 1);
  refuse(scene, [id(4), id(2)], { leftId: id(1), rightId: id(3) }, "invalid-block");
  refuse(scene, [id(4)], { leftId: id(1), rightId: id(2) }, "invalid-gap");
});

test("refuses collisions even if ID tie-breaking would give a display order", () => {
  const scene = [element(1, "a0"), element(2, "a0"), element(3, "a2")];
  assert.ok(validateElementSceneV1(scene));
  refuse(scene, [id(3)], { leftId: id(1), rightId: id(2) }, "collision");
  refuse(scene, [id(2)], { leftId: id(3), rightId: null }, "collision");

  const prefix = "a0".padEnd(limit - 1, "0");
  // Only the second proposed key collides. The first must not escape either.
  const occupied = [
    element(1, "a0"),
    element(2, prefix + "3"),
    element(3, "a2"),
    element(4, "a3"),
    element(5, prefix + "2", { isDeleted: true }),
  ];
  refuse(occupied, [id(3), id(4)], { leftId: id(1), rightId: id(2) }, "collision");
});

test("rejects stale, incomplete, reversed and nonadjacent gaps after removing the block", () => {
  const scene = [element(1, "a0"), element(2, "a1"), element(3, "a2"), element(4, "a3")];
  for (const gap of [
    null,
    {},
    { leftId: id(1) },
    { leftId: null, rightId: null },
    { leftId: id(1), rightId: id(4) },
    { leftId: id(1), rightId: id(2) },
    { leftId: id(3), rightId: id(1) },
    { leftId: id(9), rightId: id(1) },
    { leftId: null, rightId: id(3) },
    { leftId: id(1), rightId: null },
  ]) {
    refuse(scene, [id(2)], gap, "invalid-gap");
  }
});

test("validates the scene, its live ordering and the entire selection before allocating", () => {
  const scene = [element(1, "a0"), element(2, "a1")];
  const gap = { leftId: null, rightId: id(1) };
  for (const block of [null, [], [id(2), id(2)], [id(2), id(3)], [null]]) {
    refuse(scene, block, gap, "invalid-block");
  }
  for (const malformed of [
    scene.toReversed(),
    [scene[0], element(1, "a1")],
    [scene[0], element(2, "a10")],
    [scene[0], element(2, "a".repeat(limit + 1))],
    [scene[0], element(2, "a1", { boundTextId: id(3) })],
    [element(1, "A" + "0".repeat(26)), scene[1]],
  ]) {
    refuse(malformed, [id(2)], gap, "invalid-scene");
  }
});

test("every subset and gap on a small scene agrees with an independent array move", () => {
  const scene = ["Zz", "a0", "a001", "a01", "az", "b00"].map((key, i) => element(6 - i, key));
  for (let mask = 1; mask < 1 << scene.length; mask++) {
    const moving = scene
      .filter((_, i) => mask & (1 << i))
      .map((e) => e.id)
      .reverse();
    for (let position = 0; position <= scene.length - moving.length; position++) {
      checkMove(scene, moving, position);
    }
  }
  assert.deepEqual(checkMove(scene, [id(5), id(4)], 1), ["a0", "a001"]);
});
