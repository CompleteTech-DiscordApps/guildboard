import assert from "node:assert/strict";
import test from "node:test";
import { OutlineOverlapNavigation } from "./outline-overlap-navigation.mjs";

const id = (n) => `object-${n}`;
const scene = (...ids) => ids.map((objectId, index) => ({ id: objectId, index: `a${index}`, isDeleted: false }));
const rows = (...ids) => ids.map((objectId) => ({ id: objectId, label: `Label ${objectId}` }));
const input = (objects = scene(id(1), id(2), id(3)), outline = rows(id(1), id(2), id(3), "row-invoker"), extras = {}) => ({
  scene: objects, hitIds: objects.map((object) => object.id), outline, boardId: "board-a", invokerId: "row-invoker", ...extras,
});

test("previews expose an accessible label and filtered ordinal without selecting until confirmation", () => {
  const navigation = new OutlineOverlapNavigation();
  const model = input(scene(id(1), id(2), id(3)), [
    ...rows(id(1)), { id: id(2), label: "Hidden label", visible: false }, ...rows(id(3), "row-invoker"),
  ]);
  const preview = navigation.begin(model);
  assert.deepEqual(preview, {
    status: "preview", focusId: "row-invoker", activeId: id(3), label: `Label ${id(3)}`,
    ordinal: 2, total: 2, selectionId: null,
  });
  assert.equal(navigation.step(model, -1).activeId, id(1));
  assert.equal(navigation.confirm(model).selectionId, id(1));
});

test("cycles forward and backward in current layer order, including after a reorder", () => {
  const navigation = new OutlineOverlapNavigation();
  const base = input();
  assert.equal(navigation.begin(base).activeId, id(3));
  assert.equal(navigation.step(base, 1).activeId, id(1));
  assert.equal(navigation.step(base, -1).activeId, id(3));
  const reordered = input(scene(id(1), id(3), id(2)));
  assert.equal(navigation.step(reordered, 1).activeId, id(2));
  assert.equal(navigation.step(reordered, -1).activeId, id(3));
});

test("escape restores the invoking row and reports when it disappeared", () => {
  const navigation = new OutlineOverlapNavigation();
  const base = input();
  navigation.begin(base);
  assert.deepEqual(navigation.escape({ boardId: base.boardId, outline: base.outline }), {
    status: "escaped", focusId: "row-invoker", activeId: null, label: null, ordinal: 0, total: 0, selectionId: null,
  });
  navigation.begin(base);
  assert.equal(navigation.escape({ boardId: base.boardId, outline: rows(id(1), id(2), id(3)) }).status, "invoker-unavailable");
});

test("a removed active row makes confirmation stale and never returns a selection or removed label", () => {
  const navigation = new OutlineOverlapNavigation();
  const base = input();
  navigation.begin(base);
  const current = input(scene(id(1), id(2)), rows(id(1), id(2), "row-invoker"));
  const stale = navigation.confirm(current);
  assert.equal(stale.status, "stale");
  assert.equal(stale.selectionId, null);
  assert.equal(stale.label, null);
  assert.equal(JSON.stringify(stale).includes(`Label ${id(3)}`), false);
});

test("confirmation rejects a changed hit set even when the previewed row still exists", () => {
  const navigation = new OutlineOverlapNavigation();
  const base = input();
  navigation.begin(base);
  const changed = input(scene(id(1), id(2), id(3), id(4)), rows(id(1), id(2), id(3), id(4), "row-invoker"));
  assert.deepEqual(navigation.confirm(changed), {
    status: "stale", focusId: null, activeId: null, label: null, ordinal: 0, total: 0, selectionId: null,
  });
});

test("inaccessible siblings are excluded before ordinal and total; announcements contain only current labels", () => {
  const navigation = new OutlineOverlapNavigation();
  const model = input(scene(id(1), id(2), id(3), id(4)), [
    ...rows(id(1)), { id: id(2), label: "Removed secret", accessible: false },
    ...rows(id(3)), { id: id(4), label: "Hidden sibling", ariaHidden: true }, ...rows("row-invoker"),
  ]);
  const first = navigation.begin(model);
  assert.deepEqual([first.activeId, first.ordinal, first.total], [id(3), 2, 2]);
  assert.equal(JSON.stringify(first).includes("Removed secret"), false);
  assert.equal(JSON.stringify(first).includes("Hidden sibling"), false);
});

test("board switches with reused IDs invalidate the preview and confirmation", () => {
  const navigation = new OutlineOverlapNavigation();
  const firstBoard = input();
  navigation.begin(firstBoard);
  const otherBoard = input(scene(id(1), id(2), id(3)), rows(id(1), id(2), id(3)), { boardId: "board-b" });
  assert.equal(navigation.confirm(otherBoard).status, "stale");
  assert.equal(navigation.confirm(firstBoard).selectionId, null);
  assert.equal(navigation.begin(firstBoard).activeId, id(3));
});

test("invalid direction and malformed outline fail without selecting", () => {
  const navigation = new OutlineOverlapNavigation();
  const base = input();
  navigation.begin(base);
  assert.equal(navigation.step(base, 0).selectionId, null);
  assert.equal(navigation.begin(input(base.scene, [{ id: id(1) }, { id: id(1) }])).status, "unavailable");
});
