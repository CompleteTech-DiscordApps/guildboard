import assert from "node:assert/strict";
import test from "node:test";

import { projectObjectDescription } from "./object-description.mjs";

const row = (objectType, fields = {}, extra = {}) => ({
  kind: "object",
  boardId: "board-a",
  objectType,
  ...fields,
  ...extra,
});

const project = (objectRow, labels = {}) => projectObjectDescription({
  row: objectRow,
  boardId: "board-a",
  currentBoardId: "board-a",
  ...labels,
});

test("uses supplied descriptions as names and keeps decorative titles separate", () => {
  const result = project(row("shape", {
    description: "Plan for tomorrow",
    title: "Corner label",
  }), { styleLabel: "Blue outline", geometryLabel: "Rectangle, 120 by 80" });

  assert.deepEqual(result, {
    name: "Plan for tomorrow",
    details: [
      { label: "Description", value: "Plan for tomorrow" },
      { label: "Decorative label", value: "Corner label" },
      { label: "Style", value: "Blue outline" },
      { label: "Geometry", value: "Rectangle, 120 by 80" },
    ],
  });
});

test("covers text, shapes, paths and images without inventing image content", () => {
  const cases = [
    [row("text", { text: "literal <b>notes</b>" }), "Text object", [
      { label: "Text", value: "literal <b>notes</b>" },
    ]],
    [row("shape"), "Shape object", []],
    [row("path"), "Path object", []],
    [row("image", { assetName: "private-file-name.png", pixels: [1, 2, 3] }), "Image object", []],
  ];

  for (const [objectRow, name, details] of cases) {
    assert.deepEqual(project(objectRow), { name, details });
  }
});

test("keeps user text literal and preserves long Unicode without normalization", () => {
  const description = "🧭e\u0301 עברית " + "界🙂".repeat(1200);
  const result = project(row("text", { description, text: "second literal" }));

  assert.equal(result.name, description);
  assert.deepEqual(result.details, [
    { label: "Description", value: description },
    { label: "Text", value: "second literal" },
  ]);
  assert.match(project(row("text", { text: "<script>alert(1)</script>" })).details[0].value,
    /^<script>alert\(1\)<\/script>$/);
});

test("repeated titles stay literal and do not gain invented identity details", () => {
  const first = project(row("shape", { title: "Same title" }, { id: "secret-one" }));
  const second = project(row("image", { title: "Same title" }, { id: "secret-two" }));

  assert.equal(first.name, "Same title");
  assert.equal(second.name, "Same title");
  assert.deepEqual(first.details, [{ label: "Decorative label", value: "Same title" }]);
  assert.deepEqual(second.details, [{ label: "Decorative label", value: "Same title" }]);
});

test("uses a type name for unlabeled objects and omits missing geometry", () => {
  assert.deepEqual(project(row("path"), { geometryLabel: "  " }), {
    name: "Path object",
    details: [],
  });
  assert.deepEqual(project(row("image", { description: "Reference" }), { styleLabel: "Raster" }), {
    name: "Reference",
    details: [
      { label: "Description", value: "Reference" },
      { label: "Style", value: "Raster" },
    ],
  });
});

test("visibility loss clears the projection", () => {
  const visible = project(row("text", { text: "Private canvas text" }));
  assert.equal(visible.name, "Text object");
  assert.deepEqual(project(row("text", { text: "Private canvas text" }, { visible: false })), {
    name: "",
    details: [],
  });
});

test("board replacement clears a stale row and mismatched board context", () => {
  const staleRow = row("shape", { description: "Old board object" });
  assert.deepEqual(projectObjectDescription({
    row: staleRow,
    boardId: "board-a",
    currentBoardId: "board-b",
  }), { name: "", details: [] });
  assert.deepEqual(projectObjectDescription({
    row: { ...staleRow, boardId: "board-b" },
    boardId: "board-a",
    currentBoardId: "board-a",
  }), { name: "", details: [] });
});

test("returns only the approved name and ordered details fields", () => {
  const result = project(row("image", {
    description: "Diagram",
    title: "decorative",
    hiddenText: "must not escape",
    internalAssetUrl: "https://private.invalid/secret",
  }, {
    id: "hidden-id",
    x: 999,
    y: 333,
    privateMetadata: { owner: "hidden-owner" },
  }), { styleLabel: "Grayscale", geometryLabel: "Landscape" });

  assert.deepEqual(Object.keys(result), ["name", "details"]);
  assert.deepEqual(result.details.map(({ label }) => label), [
    "Description", "Decorative label", "Style", "Geometry",
  ]);
  const serialized = JSON.stringify(result);
  for (const hidden of ["hidden-id", "hiddenText", "must not escape", "private.invalid", "999", "hidden-owner"]) {
    assert.equal(serialized.includes(hidden), false, `does not expose ${hidden}`);
  }
});

test("rejects malformed, hidden and unsupported rows with an empty projection", () => {
  for (const request of [
    null,
    { row: null, boardId: "board-a", currentBoardId: "board-a" },
    { row: { ...row("shape"), kind: "heading" }, boardId: "board-a", currentBoardId: "board-a" },
    { row: row("video"), boardId: "board-a", currentBoardId: "board-a" },
  ]) {
    assert.deepEqual(projectObjectDescription(request), { name: "", details: [] });
  }
});
