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
    objects: [item("large", 1e308, -1e308, 1e307, 1e307)],
  });

  assert.equal(count(result, "top-left"), 1);
  assert.deepEqual(result.objects[0].center, { x: 1.05e308, y: -9.5e307 });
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
