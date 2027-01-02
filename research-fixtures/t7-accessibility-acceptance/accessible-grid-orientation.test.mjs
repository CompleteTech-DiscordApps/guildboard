import assert from "node:assert/strict";
import test from "node:test";

import { summarizeAccessibleGrid as summarizeGrid } from "./accessible-grid-orientation.mjs";

const summarizeAccessibleGrid = (input) => summarizeGrid({ readAccess: true, ...input });

const viewport = (x = 0, y = 0, width = 90, height = 90) => ({ x, y, width, height });
const item = (id, x, y, width, height, extra = {}) => ({
  id,
  label: id,
  readable: true,
  bounds: { x, y, width, height },
  ...extra,
});
const count = (result, region) => result.regions.find((entry) => entry.id === region)?.count;

test("counts each readable object once in the cell containing its clipped center", () => {
  const result = summarizeAccessibleGrid({
    viewport: viewport(),
    region: "center",
    objects: [
      item("northwest", 2, 3, 10, 10),
      item("middle", 40, 40, 10, 10),
      item("outside", 100, 100, 5, 5),
      item("unreadable", 42, 42, 2, 2, { readable: false }),
    ],
  });

  assert.equal(count(result, "top-left"), 1);
  assert.equal(count(result, "center"), 1);
  assert.equal(result.regions.reduce((sum, cell) => sum + cell.count, 0), 2);
  assert.deepEqual(result.objects.map((entry) => entry.id), ["middle"]);
  assert.match(result.summary, /center/i);
  assert.match(result.summary, /top to bottom.*left to right/i);
  assert.match(result.summary, /middle/);
  assert.match(result.summary, /1/);
  assert.doesNotMatch(result.summary, /pixel|color|colour/i);
});

test("orders chosen-region objects by clipped center, then y, x, and stable ID ties", () => {
  const result = summarizeAccessibleGrid({
    viewport: viewport(),
    region: "center",
    objects: [
      item("later-row", 40, 51, 2, 2),
      item("right", 51, 40, 2, 2),
      item("tie-z", 40, 40, 2, 2),
      item("tie-a", 40, 40, 2, 2),
    ],
  });

  assert.deepEqual(result.objects.map((entry) => entry.id), ["tie-a", "tie-z", "right", "later-row"]);
  assert.match(result.summary, /same position use stable ID order/i);
  assert.match(result.summary, /tie-a; tie-z; right; later-row/);
});

test("reports every spanned cell without counting a large object more than once", () => {
  const result = summarizeAccessibleGrid({
    viewport: viewport(),
    region: "center",
    objects: [item("wide", 20, 20, 50, 50)],
  });

  assert.equal(result.regions.reduce((sum, cell) => sum + cell.count, 0), 1);
  assert.equal(result.spanning.length, 1);
  assert.equal(result.spanning[0].id, "wide");
  assert.match(result.summary, /objects centered in Center/i);
  assert.match(result.summary, /counted once by its clipped center/i);
  assert.deepEqual(result.spanning[0].regions, [
    "top-left", "top-center", "top-right",
    "middle-left", "center", "middle-right",
    "bottom-left", "bottom-center", "bottom-right",
  ]);
});

test("distinguishes a covered region from one containing an object center", () => {
  const result = summarizeAccessibleGrid({
    viewport: viewport(),
    region: "top-left",
    objects: [item("full", 0, 0, 90, 90)],
  });

  assert.equal(result.selectedRegion.count, 0);
  assert.deepEqual(result.objects, []);
  assert.equal(count(result, "center"), 1);
  assert.equal(result.regions.reduce((sum, cell) => sum + cell.count, 0), 1);
  assert.ok(result.spanning[0].regions.includes("top-left"));
  assert.match(result.summary, /No readable objects are centered in Top left\./);
  assert.match(result.summary, /1 readable object is visible\./);
});

test("uses panned and zoomed viewport bounds with negative scene coordinates", () => {
  const result = summarizeAccessibleGrid({
    viewport: viewport(-120, -60, 30, 30),
    region: "top-left",
    objects: [
      item("visible", -112, -52, 2, 2),
      item("outside", -89, -52, 2, 2),
    ],
  });

  assert.equal(count(result, "top-left"), 1);
  assert.deepEqual(result.objects.map((entry) => entry.id), ["visible"]);
});

test("excludes objects that only touch the viewport edge and handles an empty view", () => {
  const result = summarizeAccessibleGrid({
    viewport: viewport(),
    region: "bottom-right",
    objects: [item("edge-only", 90, 20, 4, 4)],
  });
  const empty = summarizeAccessibleGrid({ viewport: viewport(), region: "center", objects: [] });

  assert.equal(result.regions.reduce((sum, cell) => sum + cell.count, 0), 0);
  assert.deepEqual(result.objects, []);
  assert.match(result.summary, /no readable objects/i);
  assert.equal(empty.regions.length, 9);
  assert.equal(empty.regions.reduce((sum, cell) => sum + cell.count, 0), 0);
  assert.deepEqual(empty.objects, []);
});

test("clips visible centers of objects extending beyond the viewport", () => {
  const result = summarizeAccessibleGrid({
    viewport: viewport(),
    region: "center",
    objects: [item("oversized", -1_000_000, -1_000_000, 2_000_100, 2_000_100)],
  });

  assert.equal(result.regions.reduce((sum, cell) => sum + cell.count, 0), 1);
  assert.equal(result.spanning[0].id, "oversized");
  assert.deepEqual(result.objects.map((entry) => entry.id), ["oversized"]);
});

test("uses the visible intersection center and assigns grid-line ties right and below", () => {
  const result = summarizeAccessibleGrid({
    viewport: viewport(),
    region: "middle-left",
    objects: [
      item("partly-visible", -20, 40, 40, 10),
      item("grid-line", 29, 29, 2, 2),
      item("outer-edge", 89, 89, 1, 1),
    ],
  });

  assert.equal(count(result, "middle-left"), 1);
  assert.equal(count(result, "center"), 1);
  assert.equal(count(result, "bottom-right"), 1);
  assert.deepEqual(result.objects.map((entry) => entry.id), ["partly-visible"]);
  assert.deepEqual(result.objects[0].center, { x: 10, y: 45 });
});

test("assigns ties on both translated grid lines to the right and below", () => {
  const result = summarizeAccessibleGrid({
    viewport: viewport(38.3, 38.3),
    region: "center",
    objects: [item("first", 67.3, 67.3, 2, 2), item("second", 97.3, 97.3, 2, 2)],
  });

  assert.equal(count(result, "top-left"), 0);
  assert.equal(count(result, "center"), 1);
  assert.equal(count(result, "bottom-right"), 1);
  assert.deepEqual(result.objects.map(({ id }) => id), ["first"]);
});

test("counts a center just beyond the first translated third in Center", () => {
  const result = summarizeAccessibleGrid({
    viewport: viewport(-19, -19, 60.9, 60.9),
    region: "center",
    objects: [item("crossing", 0.3, 0.3, 2, 2)],
  });

  assert.equal(count(result, "center"), 1);
  assert.deepEqual(result.objects.map(({ id }) => id), ["crossing"]);
  assert.deepEqual(result.spanning[0].regions, ["top-left", "top-center", "middle-left", "center"]);
});

test("a square starting just beyond the first translated third stays in one cell", () => {
  const result = summarizeAccessibleGrid({
    viewport: viewport(-19, -19, 60.9, 60.9),
    objects: [item("inside", 1.3, 1.3, 2, 2)],
  });

  assert.equal(count(result, "center"), 1);
  assert.deepEqual(result.spanning, []);
});

test("the second translated third can round in the opposite direction", () => {
  // The second cut is just above 1.4 on both axes.
  const result = summarizeAccessibleGrid({
    viewport: viewport(-40, -40, 62.1, 62.1),
    objects: [item("crossing", 0.4, 0.4, 2, 2), item("inside", -0.6, -0.6, 2, 2)],
  });

  assert.equal(count(result, "center"), 2);
  assert.deepEqual(result.spanning.map(({ id, regions }) => [id, regions]), [
    ["crossing", ["center", "middle-right", "bottom-center", "bottom-right"]],
  ]);
});

test("identical clipped rectangles keep ID order when the object end rounds to the viewport end", () => {
  const result = summarizeAccessibleGrid({
    viewport: viewport(),
    region: "center",
    objects: [item("z", 0.1, 40, 90, 10), item("a", 0.1, 40, 89.9, 10)],
  });

  assert.deepEqual(result.objects.map(({ id }) => id), ["a", "z"]);
  for (const object of result.objects) {
    assert.deepEqual(object.center, { x: 45.05, y: 45 });
  }
  assert.match(result.summary, /a; z\./);
});

test("clipping keeps a nearer object end even when both ends round to 90", () => {
  const result = summarizeAccessibleGrid({
    viewport: viewport(0, 0.6, 90, 89.4),
    region: "center",
    objects: [item("shorter", 40, 0.2, 10, 89.8)],
  });

  assert.deepEqual(result.objects[0].center, { x: 45, y: 45.3 });
});

test("distinguishes a small overlap from contact at a cell or viewport edge", () => {
  // Both right edges round to 30, but 0.2 + 29.8 is slightly larger.
  const objects = [item("past", 0.2, 5, 29.8, 2), item("touch", 0, 5, 30, 2)];
  const grid = summarizeAccessibleGrid({ viewport: viewport(), objects });
  const clipped = summarizeAccessibleGrid({ viewport: viewport(30), objects, region: "top-left" });

  assert.deepEqual(grid.spanning, [
    { id: "past", label: "past", regions: ["top-left", "top-center"] },
  ]);
  assert.deepEqual(clipped.objects.map(({ id }) => id), ["past"]);
});

test("a full viewport still spans all cells when the thirds are too small to represent", () => {
  const size = Number.MIN_VALUE;
  const result = summarizeAccessibleGrid({
    viewport: viewport(0, 0, size, size),
    objects: [item("full", 0, 0, size, size)],
    region: "center",
  });

  assert.equal(count(result, "center"), 1);
  assert.deepEqual(result.objects[0].center, { x: 0, y: 0 });
  assert.deepEqual(result.spanning[0].regions, result.regions.map(({ id }) => id));
});

for (const origin of [70.2, 55.2]) {
  test(`keeps equal centers in ID order with the viewport at (${origin}, ${origin})`, () => {
    const result = summarizeAccessibleGrid({
      viewport: viewport(origin, origin),
      region: "center",
      objects: [item("z", 70.2, 70.2, 60, 60), item("a", 95.2, 95.2, 10, 10)],
    });

    assert.equal(count(result, "center"), 2);
    assert.equal(result.regions.reduce((sum, cell) => sum + cell.count, 0), 2);
    assert.deepEqual(result.objects.map(({ id }) => id), ["a", "z"]);
    for (const object of result.objects) {
      assert.deepEqual(object.center, { x: 100.2, y: 100.2 });
    }
  });
}

test("clipping one axis preserves the center on the other axis", () => {
  const result = summarizeAccessibleGrid({
    viewport: viewport(55.2, 55.2),
    region: "center",
    objects: [item("top", 70.2, 40, 60, 100), item("right", 65, 70.2, 100, 60)],
  });

  assert.deepEqual(result.objects.map(({ center }) => center), [
    { x: 100.2, y: 97.6 },
    { x: 105.1, y: 100.2 },
  ]);
});

test("an object clipped to the entire viewport ties with an object at its center", () => {
  const result = summarizeAccessibleGrid({
    viewport: viewport(70.2, 70.2, 60, 60),
    region: "center",
    objects: [item("z", 0, 0, 200, 200), item("a", 95.2, 95.2, 10, 10)],
  });

  assert.deepEqual(result.objects.map(({ id }) => id), ["a", "z"]);
  assert.deepEqual(result.objects[1].center, { x: 100.2, y: 100.2 });
});

test("partial intersections keep ties on grid lines when either far edge rounds", () => {
  const result = summarizeAccessibleGrid({
    viewport: viewport(70.2, 40.2),
    region: "bottom-center",
    objects: [item("z", 40.2, 70.2, 90, 90), item("a", 95.2, 95.2, 10, 10)],
  });

  // The object supplies the right edge and the viewport supplies the bottom.
  assert.equal(count(result, "bottom-center"), 2);
  assert.deepEqual(result.objects.map(({ id }) => id), ["a", "z"]);
  assert.deepEqual(result.objects[1].center, { x: 100.2, y: 100.2 });
});

test("starting at the second column or row boundary does not span the preceding cell", () => {
  const cut = -100 + 2 * (100 / 3);
  const horizontal = summarizeAccessibleGrid({
    viewport: viewport(-100, 0, 100, 90),
    objects: [item("right", cut, 1, 5, 2)],
  });
  const vertical = summarizeAccessibleGrid({
    viewport: viewport(0, -100, 90, 100),
    objects: [item("bottom", 1, cut, 2, 5)],
  });

  assert.equal(count(horizontal, "top-right"), 1);
  assert.equal(count(vertical, "bottom-left"), 1);
  assert.deepEqual(horizontal.spanning, []);
  assert.deepEqual(vertical.spanning, []);
});

test("keeps clipped centers finite when the sum of two edges overflows", () => {
  const result = summarizeAccessibleGrid({
    viewport: viewport(1e308, -1e308, 6e307, 6e307),
    region: "top-left",
    objects: [
      item("large", 1e308, -1e308, 1e307, 1e307),
      item("clipped", 9e307, -1.1e308, 2e307, 2e307),
    ],
  });

  assert.equal(count(result, "top-left"), 2);
  assert.deepEqual(result.objects.map(({ id }) => id), ["clipped", "large"]);
  for (const object of result.objects) {
    assert.deepEqual(object.center, { x: 1.05e308, y: -9.5e307 });
  }
});

test("read withdrawal removes protected names and contents from the entire result", () => {
  const result = summarizeAccessibleGrid({
    viewport: viewport(),
    region: "center",
    readAccess: false,
    objects: [item("secret-id", 40, 40, 2, 2, { label: "Confidential title" })],
  });

  assert.doesNotMatch(JSON.stringify(result), /secret-id|Confidential title/);
  assert.deepEqual(result.objects, []);
  assert.deepEqual(result.spanning, []);
  assert.match(result.summary, /withdrawn|unavailable|no longer available/i);
});

test("does not mutate the viewport or objects or return focus, viewport, or export actions", () => {
  const sourceViewport = Object.freeze(viewport());
  const sourceItem = Object.freeze({ ...item("immutable", 40, 40, 2, 2), bounds: Object.freeze({ x: 40, y: 40, width: 2, height: 2 }) });
  const result = summarizeAccessibleGrid({ viewport: sourceViewport, region: "center", objects: Object.freeze([sourceItem]) });

  assert.deepEqual(sourceViewport, viewport());
  assert.deepEqual(sourceItem.bounds, { x: 40, y: 40, width: 2, height: 2 });
  assert.equal("focus" in result, false);
  assert.equal("viewport" in result, false);
  assert.equal("export" in result, false);
});

test("rejects malformed bounds, duplicate identities, and unknown regions", () => {
  assert.throws(() => summarizeAccessibleGrid({ viewport: null, objects: [] }), /viewport/i);
  assert.throws(() => summarizeAccessibleGrid({ viewport: viewport(), objects: [{ id: "bad", readable: true, bounds: { x: 0, y: 0, width: -1, height: 1 } }] }), /bounds|dimension|width/i);
  assert.throws(() => summarizeAccessibleGrid({ viewport: viewport(), objects: [item("same", 1, 1, 1, 1), item("same", 2, 2, 1, 1)] }), /unique|duplicate/i);
  assert.throws(() => summarizeAccessibleGrid({ viewport: viewport(), region: "middle", objects: [] }), /region/i);
});
