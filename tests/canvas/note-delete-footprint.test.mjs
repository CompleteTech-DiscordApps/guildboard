import assert from "node:assert/strict";
import test from "node:test";
import { buildBoardCut } from "../support/board-cut.mjs";
import { previewNoteDeletion } from "./note-delete-footprint.mjs";
import { validateElementSceneV1 } from "./note-rebinding.mjs";

function cut(seed = "note-delete", size = 32) {
  return buildBoardCut({ seed, size, scopes: 1 }).scopes[0].elements;
}

function select(...elements) {
  return new Map(elements.map(({ id, elementRevision }) => [id, elementRevision]));
}

function change(element, op) {
  return { elementId: element.id, expectedElementRevision: element.elementRevision, op };
}

function refused(scene, selection, budget) {
  const before = structuredClone({ scene, selection });
  assert.equal(previewNoteDeletion(scene, selection, budget), null);
  assert.deepEqual({ scene, selection }, before);
}

for (const [label, indices] of [
  ["rectangle only", [0]],
  ["text only", [1]],
  ["both partners", [1, 0]],
]) {
  test(`deleting ${label} clears both links and counts each original revision once`, () => {
    const scene = cut();
    const [box, text, peer] = scene;
    // A peer can share the note's group without taking part in its binding.
    text.groupIds = [...box.groupIds];
    peer.groupIds = [...box.groupIds];
    text.elementRevision = "9007199254740993";
    const selection = select(...indices.map((i) => scene[i]));
    const before = structuredClone({ scene, selection });
    const expected = structuredClone(scene);
    expected[0].isDeleted = indices.includes(0);
    expected[0].boundTextId = null;
    expected[1].isDeleted = indices.includes(1);
    expected[1].containerId = null;

    refused(scene, selection, 1);
    const result = previewNoteDeletion(scene, selection, 2);
    assert.ok(result);
    assert.deepEqual(result.footprint, [
      change(box, expected[0].isDeleted ? "delete" : "update"),
      change(text, expected[1].isDeleted ? "delete" : "update"),
    ]);
    assert.equal(validateElementSceneV1(result.candidate), true);
    assert.deepEqual(result.candidate, expected);
    assert.deepEqual({ scene, selection }, before);
  });
}

test("detaches the full scene including groups, point tuples and existing tombstones", () => {
  const scene = cut();
  const before = structuredClone(scene);
  const selection = select(scene[0]);
  const { candidate, footprint } = previewNoteDeletion(scene, selection, 2);
  assert.notEqual(candidate, scene);
  assert.ok(scene.some((el) => el.isDeleted && el.points));
  for (const [i, original] of scene.entries()) {
    assert.notEqual(candidate[i], original);
    assert.notEqual(candidate[i].groupIds, original.groupIds);
    if (original.points) {
      assert.notEqual(candidate[i].points, original.points);
      original.points.forEach((point, j) => assert.notEqual(candidate[i].points[j], point));
    }
  }
  candidate[0].groupIds.pop();
  candidate.find((el) => el.isDeleted && el.points).points[0][0] = 123;
  footprint[0].expectedElementRevision = "99";
  assert.deepEqual(scene, before);
  assert.deepEqual(selection, select(before[0]));
});

test("many overlapping selections use the full distinct budget regardless of request order", () => {
  const pairs = Array.from({ length: 50 }, (_, i) => cut(`pair-${i}`, 2));
  const scene = [...pairs.map(([, text]) => text), ...pairs.map(([box]) => box)];
  const chosen = pairs.flatMap(([box, text], i) => {
    if (i % 3 === 0) return [text, box];
    return i % 3 === 1 ? [box] : [text];
  });
  const selection = select(...chosen);
  assert.equal(selection.size, 67);
  const before = structuredClone(scene);
  refused(scene, selection, 99);
  const result = previewNoteDeletion(scene, selection, 100);
  assert.ok(result);
  assert.deepEqual(result, previewNoteDeletion(scene, select(...chosen.toReversed()), 100));
  assert.deepEqual(
    result.footprint,
    scene.map((el) => change(el, selection.has(el.id) ? "delete" : "update")),
  );
  assert.equal(validateElementSceneV1(result.candidate), true);
  for (const [i, el] of scene.entries()) {
    const expected = { ...el, isDeleted: selection.has(el.id), boundTextId: null };
    if (el.type === "text") expected.containerId = null;
    assert.deepEqual(result.candidate[i], expected);
  }
  assert.deepEqual(scene, before);
});

test("unbound targets leave a separate live pair and its group alone", () => {
  const scene = cut();
  const plain = scene.find((el) => el.type === "text" && !el.isDeleted && el.containerId === null);
  plain.groupIds = [...scene[0].groupIds];
  const expected = structuredClone(scene);
  expected[scene.indexOf(plain)].isDeleted = true;
  const result = previewNoteDeletion(scene, select(plain), 1);
  assert.deepEqual(result, { candidate: expected, footprint: [change(plain, "delete")] });
});

test("a mixed selection preserves newer edits and reports the surviving text revision", () => {
  const scene = cut();
  const [box, text, shape, peer] = scene;
  const selection = select(shape, box);
  text.text = "revised note";
  text.elementRevision = "71";
  peer.x += 10;
  peer.elementRevision = "72";
  const expected = structuredClone(scene);
  expected[0].isDeleted = true;
  expected[0].boundTextId = null;
  expected[1].containerId = null;
  expected[2].isDeleted = true;

  refused(scene, selection, 2);
  assert.deepEqual(previewNoteDeletion(scene, selection, 3), {
    candidate: expected,
    footprint: [change(box, "delete"), change(text, "update"), change(shape, "delete")],
  });
});

test("one stale, missing or already deleted target refuses the whole selection", () => {
  const scene = cut();
  const [box, text, other] = scene;
  const both = select(box, text);
  const stale = select(other, text);
  text.elementRevision = "3";
  refused(scene, both, 3);
  refused(scene, stale, 3);
  refused(scene, select(box, cut("missing")[0]), 3);
  refused(scene, select(box, scene.find((el) => el.isDeleted)), 3);
  refused(scene, new Map([[box.id, Number(box.elementRevision)]]), 2);
});

test("a valid rebind after selection cannot redirect a stale delete to the new partner", () => {
  const scene = cut();
  const [box, text] = scene;
  const selection = select(text);
  const replacement = scene.find(
    (el) => el.type === "rectangle" && el.boundTextId === null && !el.isDeleted,
  );
  box.boundTextId = null;
  text.containerId = replacement.id;
  replacement.boundTextId = text.id;
  for (const el of [box, text, replacement]) el.elementRevision = "42";
  assert.equal(validateElementSceneV1(scene), true);
  refused(scene, selection, 2);
});

test("never repairs or ignores an invalid original scene, even on a double delete", () => {
  const scene = cut();
  const [box, text, ...rest] = scene;
  for (const invalid of [
    [box, ...rest],
    [text, ...rest],
    [box, { ...text, isDeleted: true }, ...rest],
    [{ ...box, isDeleted: true }, text, ...rest],
    [box, { ...text, containerId: null }, ...rest],
    [{ ...box, boundTextId: null }, text, ...rest],
    [box, text, ...rest, text],
  ]) {
    refused(invalid, select(invalid[0]), 2);
  }
  refused([{ ...box, boundTextId: null }, text], select(box, text), 2);
  scene.find((el) => el.type === "arrow").startBinding = box.id;
  refused(scene, select(box), 2);
});

test("requires an explicit nonempty selection and a positive safe integer budget", () => {
  const scene = cut();
  for (const budget of [undefined, null, 0, -1, 2.5, "2", NaN, Infinity, 2 ** 53]) {
    refused(scene, select(scene[0]), budget);
  }
  for (const selection of [undefined, null, [], new Map(), new Set([scene[0].id])]) {
    refused(scene, selection, 2);
  }
});
