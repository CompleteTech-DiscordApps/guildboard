import assert from "node:assert/strict";
import { test } from "node:test";
import {
  ELEMENT_LIMITS_V1,
  parseElementV1,
  validateElementSceneV1,
  validateElementV1,
} from "../../packages/contracts/dist/element.js";

const id = "12345678-1234-1234-1234-123456789abc";
const base = {
  schemaVersion: 1,
  id,
  elementRevision: "1",
  type: "line",
  x: 0,
  y: 0,
  width: 10,
  height: 10,
  angle: 0,
  strokeColor: "#000000",
  backgroundColor: "transparent",
  strokeWidth: 1,
  opacity: 100,
  index: "a0",
  groupIds: [],
  isDeleted: false,
  link: null,
  locked: false,
  boundTextId: null,
  points: [[0, 0], [1, 1]],
};

const stroke = (type, points, overrides = {}) => ({
  ...base,
  ...overrides,
  type,
  points,
  ...(type === "arrow" ? { startBinding: null, endBinding: null, elbowed: false } : {}),
});
const clone = (value) => structuredClone(value);

test("freedraw, line, and unbound arrow accept exact point and coordinate bounds", () => {
  const points = Array.from({ length: ELEMENT_LIMITS_V1.points }, (_, index) =>
    index === 0 ? [-ELEMENT_LIMITS_V1.coordinate, ELEMENT_LIMITS_V1.coordinate] : [-7, -11],
  );

  for (const type of ["freedraw", "line", "arrow"]) {
    const candidate = stroke(type, points);
    assert.equal(validateElementV1(candidate), true, `${type} decoded element`);
    assert.equal(validateElementSceneV1([candidate]), true, `${type} scene`);
    const parsed = parseElementV1(JSON.stringify(candidate));
    assert.equal(parsed.ok, true, `${type} JSON parse`);
    assert.deepEqual(parsed.value, candidate);
  }
});

test("bad stroke geometry is rejected without mutating reusable inputs or valid siblings", () => {
  const valid = stroke("freedraw", [[-1_000_000, -1_000_000], [0, 0], [0, 0]]);
  const overPointLimit = stroke("line", Array.from({ length: 1025 }, () => [0, 0]));
  const overCoordinate = stroke("arrow", [[0, 0], [1_000_001, -1]]);
  const underCoordinate = stroke("freedraw", [[0, 0], [-1_000_001, 1]]);
  const malformedFinalPair = stroke("line", [[0, 0], [-1, -1], [2]]);

  for (const invalid of [overPointLimit, overCoordinate, underCoordinate, malformedFinalPair]) {
    const before = clone(invalid);
    assert.equal(validateElementV1(invalid), false, `${invalid.type} element`);
    assert.deepEqual(invalid, before, `${invalid.type} validator preserved input`);
    assert.equal(validateElementSceneV1([valid, invalid]), false, `${invalid.type} scene`);
    assert.deepEqual(invalid, before, `${invalid.type} scene validator preserved input`);
    const raw = JSON.stringify(invalid);
    assert.equal(parseElementV1(raw).ok, false, `${invalid.type} parser`);
    assert.deepEqual(invalid, before, `${invalid.type} parser preserved source geometry`);
    assert.equal(validateElementV1(valid), true, "valid sibling remains reusable");
    assert.equal(parseElementV1(JSON.stringify(valid)).ok, true, "valid sibling still parses");
  }

  assert.equal(validateElementV1(valid), true, "repeated points and negative offsets are valid");
  assert.equal(validateElementSceneV1([valid]), true);
});

test("raw encoded byte budget is independent of decoded stroke geometry", () => {
  const candidate = stroke("arrow", [[-1_000_000, -4], [-1_000_000, -4]]);
  const compact = JSON.stringify(candidate);
  const paddingBytes = ELEMENT_LIMITS_V1.bytes - Buffer.byteLength(compact, "utf8");
  assert.ok(paddingBytes > 0);
  const atLimit = compact + " ".repeat(paddingBytes);
  const beyondLimit = atLimit + " ";

  assert.equal(Buffer.byteLength(atLimit, "utf8"), ELEMENT_LIMITS_V1.bytes);
  assert.equal(Buffer.byteLength(beyondLimit, "utf8"), ELEMENT_LIMITS_V1.bytes + 1);
  assert.deepEqual(JSON.parse(compact).points, JSON.parse(atLimit).points);
  const exact = parseElementV1(atLimit);
  assert.equal(exact.ok, true);
  assert.deepEqual(exact.value.points, candidate.points);
  assert.deepEqual(parseElementV1(beyondLimit), { ok: false, code: "PAYLOAD_TOO_LARGE" });
});
