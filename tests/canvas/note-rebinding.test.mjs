import test from "node:test";
import assert from "node:assert/strict";
import { rebindNoteText, validateElementSceneV1 } from "./note-rebinding.mjs";

const id = (n) => `00000000-0000-0000-0000-${String(n).padStart(12, "0")}`;
const index = `A${"0".repeat(25)}1`;
const base = (n, type, extra = {}) => ({
  schemaVersion: 1,
  id: id(n),
  elementRevision: "1",
  type,
  x: n * 3,
  y: n * 5,
  width: 100 + n,
  height: 80 + n,
  angle: 0.25,
  strokeColor: "#112233",
  backgroundColor: "#ddeeff",
  strokeWidth: 2,
  opacity: 87,
  index,
  groupIds: [],
  isDeleted: false,
  link: null,
  locked: false,
  boundTextId: null,
  ...extra,
});
const rectangle = (n, boundTextId = null, extra = {}) =>
  base(n, "rectangle", { boundTextId, ...extra });
const text = (n, containerId = null, extra = {}) =>
  base(n, "text", { text: `note ${n}`, containerId, ...extra });
const attachedScene = () => [rectangle(1, id(2)), text(2, id(1))];
const snapshot = (scene) => structuredClone(scene);

function assertUntouched(scene, before) {
  assert.deepEqual(scene, before);
}

test("starts from a complete v1 scene and attaches an existing plain text both ways", () => {
  const scene = [rectangle(1), text(2)];
  assert.equal(validateElementSceneV1(scene), true);
  const before = snapshot(scene);
  const candidate = rebindNoteText(scene, id(2), id(1));
  assert.ok(candidate);
  assert.equal(validateElementSceneV1(candidate), true);
  assert.equal(candidate[0].boundTextId, id(2));
  assert.equal(candidate[1].containerId, id(1));
  assertUntouched(scene, before);
  assert.ok(Object.isFrozen(candidate));
  assert.ok(Object.isFrozen(candidate[0]));
  assert.ok(Object.isFrozen(candidate[1]));
});

test("detaches both directions and rejects repeated detach without changing either partner", () => {
  const scene = attachedScene();
  const before = snapshot(scene);
  const detached = rebindNoteText(scene, id(2), null);
  assert.ok(detached);
  assert.equal(detached[0].boundTextId, null);
  assert.equal(detached[1].containerId, null);
  assert.equal(validateElementSceneV1(detached), true);
  assertUntouched(scene, before);
  assert.equal(rebindNoteText(detached, id(2), null), null);
  assert.equal(detached[0].boundTextId, null);
  assert.equal(detached[1].containerId, null);
});

test("transfers a bound note to an empty rectangle and returns it", () => {
  const scene = [...attachedScene(), rectangle(3)];
  const before = snapshot(scene);
  const transferred = rebindNoteText(scene, id(2), id(3));
  assert.ok(transferred);
  assert.equal(transferred[0].boundTextId, null);
  assert.equal(transferred[1].containerId, id(3));
  assert.equal(transferred[2].boundTextId, id(2));
  assert.equal(validateElementSceneV1(transferred), true);
  assertUntouched(scene, before);

  const returned = rebindNoteText(transferred, id(2), id(1));
  assert.ok(returned);
  assert.equal(returned[0].boundTextId, id(2));
  assert.equal(returned[1].containerId, id(1));
  assert.equal(returned[2].boundTextId, null);
  assert.equal(validateElementSceneV1(returned), true);
});

test("preserves IDs, revisions, styles, geometry and unrelated elements", () => {
  const source = rectangle(1, id(2), { x: 120, strokeColor: "#abcdef", elementRevision: "8" });
  const note = text(2, id(1), { y: 44, opacity: 33, elementRevision: "9" });
  const unrelated = rectangle(3, null, { x: -77, backgroundColor: "transparent", elementRevision: "12" });
  const scene = [source, note, unrelated];
  const candidate = rebindNoteText(scene, id(2), null);
  assert.ok(candidate);
  for (const [before, after] of [[source, candidate[0]], [note, candidate[1]], [unrelated, candidate[2]]]) {
    assert.equal(after.id, before.id);
    assert.equal(after.elementRevision, before.elementRevision);
    for (const key of ["x", "y", "width", "height", "angle", "strokeColor", "backgroundColor", "strokeWidth", "opacity", "index", "groupIds"])
      assert.deepEqual(after[key], before[key]);
  }
  assert.notEqual(candidate[2], unrelated);
});

test("rejects occupied destinations, missing or deleted partners, wrong types and repeated binding", () => {
  const scene = [...attachedScene(), rectangle(3, id(4)), text(4, id(3)), rectangle(5), text(6), rectangle(7, null, { isDeleted: true })];
  const original = snapshot(scene);
  for (const destination of [id(3), id(4), id(7), id(99), id(2), id(6)]) {
    assert.equal(rebindNoteText(scene, id(2), destination), null, destination);
    assertUntouched(scene, original);
  }
  assert.equal(rebindNoteText(scene, id(99), id(5)), null);
  assert.equal(rebindNoteText(scene, id(1), id(5)), null);
  assert.equal(rebindNoteText(scene, id(2), id(1)), null);

  const deletedPartner = [rectangle(1, id(2)), text(2, id(1), { isDeleted: true })];
  assert.equal(validateElementSceneV1(deletedPartner), false);
  assert.equal(rebindNoteText(deletedPartner, id(2), null), null);
});

test("rejects malformed or incomplete starting scenes without changing either partner", () => {
  const invalidScenes = [
    [rectangle(1, id(2))],
    [text(2, id(1))],
    [rectangle(1, id(2)), text(2, null)],
    [rectangle(1), text(2), text(2)],
  ];
  for (const scene of invalidScenes) {
    const before = snapshot(scene);
    assert.equal(rebindNoteText(scene, id(2), null), null);
    assertUntouched(scene, before);
  }
});

test("handles a complete scene at the v1 element bound", () => {
  const scene = [
    rectangle(1, id(2)),
    text(2, id(1)),
    ...Array.from({ length: 9998 }, (_, i) => rectangle(i + 3)),
  ];
  assert.equal(scene.length, 10000);
  assert.equal(validateElementSceneV1(scene), true);
  const candidate = rebindNoteText(scene, id(2), null);
  assert.ok(candidate);
  assert.equal(candidate.length, 10000);
  assert.equal(validateElementSceneV1(candidate), true);
  assert.equal(candidate[0].boundTextId, null);
  assert.equal(candidate[1].containerId, null);
});
