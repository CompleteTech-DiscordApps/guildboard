import assert from "node:assert/strict";
import { test } from "node:test";
import { projectNoteOutline } from "./note-outline.mjs";

const id = (last) => `12345678-1234-1234-1234-123456789${last}`;
const rectId = id("abc");
const firstTextId = id("abd");
const secondRectId = id("abe");
const secondTextId = id("abf");

const base = {
  schemaVersion: 1,
  elementRevision: "1",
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
};

const rectangle = (elementId, boundTextId = null, isDeleted = false) => ({
  ...base,
  id: elementId,
  type: "rectangle",
  boundTextId,
  isDeleted,
});

const text = (elementId, value, containerId = null, isDeleted = false) => ({
  ...base,
  id: elementId,
  type: "text",
  boundTextId: null,
  text: value,
  containerId,
  isDeleted,
});

test("projects one editable target for a reciprocal sticky pair, regardless of scene order", () => {
  const scene = [
    text(firstTextId, "First note", rectId),
    rectangle(rectId, firstTextId),
  ];

  assert.deepEqual(projectNoteOutline(scene), [
    { textElementId: firstTextId, containerElementId: rectId, text: "First note" },
  ]);
});

test("keeps distinct identities when two text targets have identical labels", () => {
  const scene = [
    rectangle(rectId, firstTextId),
    text(firstTextId, "Same label", rectId),
    rectangle(secondRectId, secondTextId),
    text(secondTextId, "Same label", secondRectId),
  ];

  assert.deepEqual(projectNoteOutline(scene), [
    { textElementId: firstTextId, containerElementId: rectId, text: "Same label" },
    { textElementId: secondTextId, containerElementId: secondRectId, text: "Same label" },
  ]);
});

test("includes standalone text once and excludes deleted elements", () => {
  const liveId = id("ac0");
  const deletedId = id("ac1");
  const scene = [
    text(liveId, "Standalone"),
    rectangle(id("ac2")),
    text(deletedId, "Gone", null, true),
    rectangle(id("ac3"), null, true),
  ];

  assert.deepEqual(projectNoteOutline(scene), [
    { textElementId: liveId, containerElementId: null, text: "Standalone" },
  ]);
});

test("rejects broken bindings before producing any outline", () => {
  const scene = [
    rectangle(rectId, firstTextId),
    text(firstTextId, "Broken", secondRectId),
  ];

  assert.throws(() => projectNoteOutline(scene), TypeError);
});

test("preserves literal markup-like text, line breaks and Unicode", () => {
  const value = "<b>literal</b>\n雪 🌱";
  assert.deepEqual(projectNoteOutline([text(firstTextId, value)]), [
    { textElementId: firstTextId, containerElementId: null, text: value },
  ]);
});

test("tracks remote text changes and rejects a withdrawn scene without stale results", () => {
  const initial = projectNoteOutline([text(firstTextId, "Before")]);
  const changed = projectNoteOutline([text(firstTextId, "After")]);

  assert.equal(initial[0].text, "Before");
  assert.equal(changed[0].text, "After");
  assert.throws(() => projectNoteOutline(undefined), TypeError);
});

test("returns detached targets without mutating or retaining the source scene", () => {
  const source = [text(firstTextId, "Original")];
  const outline = projectNoteOutline(source);

  outline[0].text = "Changed output";
  outline.push({ textElementId: secondTextId, containerElementId: null, text: "Extra" });

  assert.equal(source[0].text, "Original");
  assert.deepEqual(projectNoteOutline(source), [
    { textElementId: firstTextId, containerElementId: null, text: "Original" },
  ]);
});
