import assert from "node:assert/strict";
import test from "node:test";

import {
  createAccessibleColorComparison,
  MIXED_COLOR,
  NO_FILL,
  UNAVAILABLE_COLOR,
} from "./accessible-color-comparison.mjs";

function element(tagName, document) {
  const attributes = new Map();
  const children = [];
  let text = "";
  return {
    tagName: tagName.toLowerCase(),
    children,
    hidden: false,
    parent: null,
    scope: null,
    get textContent() { return text + children.map((child) => child.textContent).join(""); },
    set textContent(value) { text = String(value); children.length = 0; },
    appendChild(child) { children.push(child); child.parent = this; return child; },
    setAttribute(name, value) { attributes.set(name, String(value)); },
    getAttribute(name) { return attributes.get(name) ?? null; },
  };
}

function fixture(input = {}) {
  const document = { createElement: (name) => element(name, document) };
  const root = element("section", document);
  const comparison = createAccessibleColorComparison({
    document, root, scope: "board-1", readAccess: true, swatches: [], ...input,
  });
  return { document, root, comparison };
}

function sample(overrides = {}) {
  return {
    id: "a",
    label: "Object A",
    readable: true,
    foreground: "#aabbcc",
    fill: "#112233",
    opacity: 1,
    ...overrides,
  };
}

function rows(fixture) {
  return fixture.comparison.tableBody.children;
}

function cells(row) {
  return row.children;
}

test("compares normalized color notation and keeps a semantic table in reading order", () => {
  const view = fixture({
    scope: "board-1",
    readAccess: true,
    swatches: [
      sample({ id: "one", label: "Reference" }),
      sample({ id: "two", label: "Compared", foreground: "rgb(170, 187, 204)", opacity: "100%" }),
    ],
  });
  assert.equal(view.root.children[0], view.comparison.summary);
  assert.equal(view.root.children[1], view.comparison.table);
  assert.deepEqual(view.comparison.headers.map((header) => header.textContent), [
    "Object", "Foreground", "Fill", "Opacity", "Compared with reference",
  ]);
  assert.equal(rows(view).length, 2);
  assert.equal(cells(rows(view)[1])[1].textContent, "#AABBCC");
  assert.equal(cells(rows(view)[1])[4].textContent, "Matches reference");
  assert.match(view.comparison.summary.textContent, /same foreground, fill, and opacity/);
});

test("reports an opacity-only difference and gives a plain text alternative", () => {
  const view = fixture({
    scope: "board-1",
    readAccess: true,
    swatches: [sample(), sample({ id: "b", label: "Object B", opacity: 0.4 })],
  });
  assert.equal(cells(rows(view)[1])[4].textContent, "Differs: opacity");
  assert.match(view.comparison.summary.textContent, /opacity-only difference/);
  assert.match(view.comparison.summary.textContent, /Object B/);
});

test("offers a plain text alternative that names a color-only property difference", () => {
  const view = fixture({
    swatches: [sample(), sample({ id: "b", label: "Object B", fill: "#445566" })],
  });
  assert.equal(cells(rows(view)[1])[4].textContent, "Differs: fill");
  assert.match(view.comparison.summary.textContent, /color-only difference in fill/);
  assert.match(view.comparison.summary.textContent, /fill #112233 versus #445566/);
});

test("distinguishes transparent, no fill, mixed and unavailable values without naming colors", () => {
  const view = fixture({
    scope: "board-1",
    readAccess: true,
    swatches: [
      sample({ id: "a", label: "A", fill: "transparent", opacity: 1 }),
      sample({ id: "b", label: "B", fill: NO_FILL, opacity: MIXED_COLOR }),
      sample({ id: "c", label: "C", foreground: UNAVAILABLE_COLOR, fill: undefined, opacity: undefined }),
    ],
  });
  assert.equal(cells(rows(view)[0])[2].textContent, "Transparent");
  assert.equal(cells(rows(view)[1])[2].textContent, "No fill");
  assert.equal(cells(rows(view)[1])[3].textContent, "Mixed");
  assert.equal(cells(rows(view)[2])[1].textContent, "Unavailable");
  assert.equal(cells(rows(view)[2])[2].textContent, "Unavailable");
  assert.equal(cells(rows(view)[2])[3].textContent, "Unavailable");
  assert.doesNotMatch(view.comparison.summary.textContent, /red|blue|black|white/i);
});

test("preserves duplicate labels as separate rows and escapes synthetic label text", () => {
  const markup = "<img src=x onerror=alert(1)>";
  const view = fixture({
    scope: "board-1",
    readAccess: true,
    swatches: [sample({ id: "a", label: markup }), sample({ id: "b", label: markup })],
  });
  assert.equal(rows(view).length, 2);
  assert.equal(cells(rows(view)[0])[0].textContent, markup);
  assert.equal(cells(rows(view)[1])[0].textContent, `${markup} (2)`);
  assert.equal(cells(rows(view)[0])[0].children.length, 0);
  assert.equal(cells(rows(view)[1])[0].children.length, 0);
});

test("keeps a later numbered label distinct in row headers and the spoken summary", () => {
  const view = fixture({
    swatches: [
      sample({ id: "a", label: "Object" }),
      sample({ id: "b", label: "Object", opacity: 0.4 }),
      sample({ id: "c", label: "Object (2)" }),
    ],
  });
  assert.deepEqual(rows(view).map((row) => cells(row)[0].textContent), ["Object", "Object (3)", "Object (2)"]);
  assert.equal(view.comparison.summary.textContent, [
    "Reference: Object.",
    "Object (3): opacity-only difference from the reference.",
    "Object (2): same foreground, fill, and opacity as the reference.",
  ].join(" "));
});

test("uses the first free suffix across readable labels and earlier generated names", () => {
  const view = fixture({
    swatches: [
      sample({ id: "a", label: "Shape (2)" }),
      sample({ id: "b", label: "Shape" }),
      sample({ id: "c", label: "Shape (3)", readable: false }),
      sample({ id: "d", label: " Shape " }),
      sample({ id: "e", label: "Shape" }),
      sample({ id: "f", label: "Shape (4)" }),
      sample({ id: "g", label: "Shape (2)" }),
      sample({ id: "h", label: "Shape (2) (2)" }),
    ],
  });
  assert.deepEqual(rows(view).map((row) => cells(row)[0].textContent), [
    "Shape (2)", "Shape", "Shape (3)", "Shape (5)", "Shape (4)", "Shape (2) (3)", "Shape (2) (2)",
  ]);
});

test("omits inaccessible objects and clears all prior rows and text after access or scope loss", () => {
  const view = fixture({
    scope: "board-1",
    readAccess: true,
    swatches: [sample(), sample({ id: "hidden", label: "Secret", readable: false })],
  });
  assert.equal(rows(view).length, 1);
  assert.doesNotMatch(view.comparison.table.textContent, /Secret/);
  view.comparison.update({ scope: "board-1", readAccess: false, swatches: [sample({ label: "Secret" })] });
  assert.equal(rows(view).length, 0);
  assert.equal(view.comparison.summary.textContent, "");
  assert.equal(view.comparison.table.hidden, true);
  view.comparison.update({ scope: "board-2", readAccess: true, swatches: [sample({ id: "new", label: "New scope" })] });
  assert.equal(rows(view).length, 1);
  assert.match(view.comparison.table.textContent, /New scope/);
  assert.doesNotMatch(view.comparison.table.textContent, /Object A|Secret/);
});

test("bounds the number of projected swatches and rejects malformed colors or opacity", () => {
  const view = fixture();
  assert.throws(() => view.comparison.update({
    scope: "board-1", readAccess: true,
    swatches: Array.from({ length: 9 }, (_, index) => sample({ id: String(index) })),
  }), /at most 8/);
  assert.throws(() => view.comparison.update({
    scope: "board-1", readAccess: true, swatches: [sample({ foreground: "rebeccapurple" })],
  }), /supported color/);
  assert.throws(() => view.comparison.update({
    scope: "board-1", readAccess: true, swatches: [sample({ opacity: 1.1 })],
  }), /opacity/);
  assert.equal(rows(view).length, 0);
});
