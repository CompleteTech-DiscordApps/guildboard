import assert from "node:assert/strict";
import test from "node:test";
import { traverseOutlineField } from "./outline-field-traversal.mjs";

const field = (key, options = {}) => ({ key, ...options });
const object = (id, fields, options = {}) => ({ kind: "object", id, fields, ...options });
const heading = (id, options = {}) => ({ kind: "heading", id, ...options });
const move = (outline, columns, currentObjectId, propertyKey, direction, extra = {}) =>
  traverseOutlineField({ outline, columns, currentObjectId, propertyKey, direction, ...extra });

test("moves across mixed text and shape rows with the same property", () => {
  const outline = [
    object("text-a", { text: field("text"), x: field("x") }),
    heading("section"),
    object("shape-b", { x: field("x"), width: field("width") }),
    object("text-c", { text: field("text"), x: field("x") }),
  ];

  assert.deepEqual(move(outline, ["text", "x", "width"], "text-a", "x", "next"), {
    status: "moved", objectId: "shape-b", propertyKey: "x", rowIndex: 2, columnIndex: 1,
  });
  assert.deepEqual(move(outline, ["text", "x", "width"], "shape-b", "x", "next"), {
    status: "moved", objectId: "text-c", propertyKey: "x", rowIndex: 3, columnIndex: 1,
  });
});

test("skips headings, hidden objects and objects without the requested field", () => {
  const outline = [
    object("first", { x: field("x") }),
    heading("hidden-heading", { visible: false }),
    object("hidden", { x: field("x") }, { visible: false }),
    object("missing", { text: field("text") }),
    object("last", { x: field("x") }),
  ];

  assert.deepEqual(move(outline, ["x", "text"], "first", "x", "next"), {
    status: "moved", objectId: "last", propertyKey: "x", rowIndex: 4, columnIndex: 0,
  });
});

test("a field disabled during editing is unavailable and is skipped", () => {
  const outline = [
    object("first", { x: field("x") }),
    object("disabled", { x: field("x", { disabled: true }) }),
    object("last", { x: field("x") }),
  ];

  assert.deepEqual(move(outline, ["x"], "first", "x", "next"), {
    status: "moved", objectId: "last", propertyKey: "x", rowIndex: 2, columnIndex: 0,
  });
});

test("a dirty current field blocks movement and leaves its draft untouched", () => {
  const draft = { value: "unsaved text", revision: 7 };
  const result = move([
    object("first", { text: field("text") }),
    object("second", { text: field("text") }),
  ], ["text"], "first", "text", "next", { dirty: true, draft });

  assert.deepEqual(result, { status: "blocked", reason: "dirty-field", objectId: "first", propertyKey: "text", draft });
  assert.equal(result.draft, draft);
  assert.equal(draft.value, "unsaved text");
});

test("column reordering changes only the returned position, not logical identity", () => {
  const outline = [object("first", { x: field("x") }), object("second", { x: field("x") })];

  assert.deepEqual(move(outline, ["text", "x", "width"], "first", "x", "next"), {
    status: "moved", objectId: "second", propertyKey: "x", rowIndex: 1, columnIndex: 1,
  });
  assert.deepEqual(move(outline, ["x", "width", "text"], "first", "x", "next"), {
    status: "moved", objectId: "second", propertyKey: "x", rowIndex: 1, columnIndex: 0,
  });
});

test("empty lists, unavailable current fields and boundaries are explicit", () => {
  assert.deepEqual(move([], ["x"], "missing", "x", "next"), { status: "unavailable", reason: "current-object-missing" });
  assert.deepEqual(move([object("only", { x: field("x") })], ["x"], "only", "x", "next"), {
    status: "boundary", direction: "next", objectId: "only", propertyKey: "x", rowIndex: 0, columnIndex: 0,
  });
  assert.deepEqual(move([object("only", { x: field("x", { available: false }) })], ["x"], "only", "x", "next"), {
    status: "unavailable", reason: "current-field-unavailable",
  });
});

test("previous traversal follows visible outline order and returns a boundary without wrapping", () => {
  const outline = [
    object("first", { x: field("x") }),
    heading("section"),
    object("middle", { x: field("x") }),
    object("last", { x: field("x") }),
  ];

  assert.deepEqual(move(outline, ["x"], "last", "x", "previous"), {
    status: "moved", objectId: "middle", propertyKey: "x", rowIndex: 2, columnIndex: 0,
  });
  assert.deepEqual(move(outline, ["x"], "first", "x", "previous"), {
    status: "boundary", direction: "previous", objectId: "first", propertyKey: "x", rowIndex: 0, columnIndex: 0,
  });
});

test("invalid outlines, duplicate identities and invalid directions fail closed", () => {
  assert.deepEqual(move(null, ["x"], "first", "x", "next"), { status: "unavailable", reason: "invalid-outline" });
  assert.deepEqual(move([object("same", { x: field("x") }), object("same", { x: field("x") })], ["x"], "same", "x", "next"), {
    status: "unavailable", reason: "invalid-outline",
  });
  assert.deepEqual(move([object("only", { x: field("x") })], ["x"], "only", "x", "sideways"), {
    status: "unavailable", reason: "invalid-navigation",
  });
});
