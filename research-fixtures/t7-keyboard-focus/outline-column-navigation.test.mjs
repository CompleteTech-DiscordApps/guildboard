import assert from "node:assert/strict";
import test from "node:test";
import { proposeOutlineColumnNavigation } from "./outline-column-navigation.mjs";

const field = (options = {}) => ({ ...options });
const object = (id, fields, options = {}) => ({ kind: "object", id, fields, ...options });
const heading = (id, options = {}) => ({ kind: "heading", id, ...options });
const vertical = (outline, columns, currentObjectId, propertyKey, direction, preferredColumnKey = propertyKey) =>
  proposeOutlineColumnNavigation({ outline, columns, currentObjectId, propertyKey, direction, preferredColumnKey });
const target = (objectId, propertyKey, rowIndex, columnIndex) => ({ objectId, propertyKey, rowIndex, columnIndex });

test("vertical movement follows the intended column across headings and comparable rows", () => {
  const outline = [
    object("a", { text: field(), x: field(), width: field() }),
    heading("section"),
    object("b", { text: field(), x: field(), width: field() }),
    object("c", { text: field(), x: field(), width: field() }),
  ];
  assert.deepEqual(vertical(outline, ["text", "x", "width"], "a", "x", "next"), {
    status: "moved", target: target("b", "x", 2, 1), preferredColumnKey: "x",
  });
});

test("a sparse-row fallback does not replace the remembered column", () => {
  const outline = [
    object("a", { text: field(), x: field(), width: field() }),
    object("sparse", { text: field(), width: field() }),
    object("c", { text: field(), x: field(), width: field() }),
  ];
  const fallback = vertical(outline, ["text", "x", "width"], "a", "x", "next");
  assert.deepEqual(fallback, {
    status: "moved", target: target("sparse", "text", 1, 0), preferredColumnKey: "x",
  });
  assert.deepEqual(vertical(outline, ["text", "x", "width"], "sparse", "width", "next", fallback.preferredColumnKey), {
    status: "moved", target: target("c", "x", 2, 1), preferredColumnKey: "x",
  });
});

test("fallback chooses the nearest available editable column with a left tie break", () => {
  const outline = [object("a", { text: field(), x: field(), width: field() }),
    object("b", { text: field(), width: field() })];
  assert.deepEqual(vertical(outline, ["text", "x", "width"], "a", "x", "next"), {
    status: "moved", target: target("b", "text", 1, 0), preferredColumnKey: "x",
  });
});

test("hidden, read-only, disabled and missing fields are skipped", () => {
  const outline = [
    object("a", { x: field() }),
    object("hidden-row", { x: field() }, { visible: false }),
    object("hidden-field", { x: field({ hidden: true }) }),
    object("read-only", { x: field({ readOnly: true }) }),
    object("disabled", { x: field({ disabled: true }) }),
    object("missing", {}),
    object("last", { x: field() }),
  ];
  assert.deepEqual(vertical(outline, ["x", "text"], "a", "x", "next"), {
    status: "moved", target: target("last", "x", 6, 0), preferredColumnKey: "x",
  });
});

test("reverse movement uses the remembered column after fallback", () => {
  const outline = [object("first", { text: field(), x: field() }),
    object("sparse", { text: field() }), object("last", { text: field(), x: field() })];
  assert.deepEqual(vertical(outline, ["text", "x"], "last", "x", "previous"), {
    status: "moved", target: target("sparse", "text", 1, 0), preferredColumnKey: "x",
  });
  assert.deepEqual(vertical(outline, ["text", "x"], "sparse", "text", "previous", "x"), {
    status: "moved", target: target("first", "x", 0, 1), preferredColumnKey: "x",
  });
});

test("explicit horizontal refocusing resets the remembered column", () => {
  const outline = [object("a", { text: field(), x: field(), width: field() }),
    object("sparse", { text: field(), width: field() }),
    object("c", { text: field(), x: field(), width: field() })];
  const horizontal = proposeOutlineColumnNavigation({
    outline, columns: ["text", "x", "width"], currentObjectId: "sparse", propertyKey: "text", direction: "horizontal",
  });
  assert.deepEqual(horizontal, {
    status: "moved", target: target("sparse", "text", 1, 0), preferredColumnKey: "text",
  });
  assert.deepEqual(vertical(outline, ["text", "x", "width"], "sparse", "text", "next", horizontal.preferredColumnKey), {
    status: "moved", target: target("c", "text", 2, 0), preferredColumnKey: "text",
  });
});

test("first and last boundaries do not wrap and preserve the preference", () => {
  const outline = [object("first", { x: field() }), heading("section"), object("last", { x: field() })];
  assert.deepEqual(vertical(outline, ["x"], "first", "x", "previous"), {
    status: "boundary", target: target("first", "x", 0, 0), preferredColumnKey: "x",
  });
  assert.deepEqual(vertical(outline, ["x"], "last", "x", "next"), {
    status: "boundary", target: target("last", "x", 2, 0), preferredColumnKey: "x",
  });
});

test("removal of the active object returns no focus proposal", () => {
  assert.deepEqual(vertical([object("other", { x: field() })], ["x"], "removed", "x", "next"), {
    status: "unavailable", reason: "current-object-missing", target: null,
  });
});

test("navigation is a pure focus proposal and never reads or changes field contents", () => {
  const contents = { value: "keep this", revision: 3 };
  const outline = [object("a", { x: { ...field(), value: contents } }),
    object("b", { x: { ...field(), value: contents } })];
  const before = structuredClone(outline);
  const result = vertical(outline, ["x"], "a", "x", "next");
  assert.deepEqual(result, { status: "moved", target: target("b", "x", 1, 0), preferredColumnKey: "x" });
  assert.deepEqual(outline, before);
  assert.deepEqual(contents, { value: "keep this", revision: 3 });
});

test("invalid observations and navigation fail closed", () => {
  const valid = { outline: [object("a", { x: field() })], columns: ["x"], currentObjectId: "a", propertyKey: "x", direction: "next" };
  for (const request of [
    null, { ...valid, outline: [object("a", { x: field() }), object("a", { x: field() })] },
    { ...valid, columns: ["x", "x"] }, { ...valid, direction: "sideways" },
    { ...valid, preferredColumnKey: "absent" }, { ...valid, currentObjectId: "" },
  ]) {
    const result = proposeOutlineColumnNavigation(request);
    assert.equal(result.status, "unavailable");
    assert.equal(result.target, null);
  }
});
