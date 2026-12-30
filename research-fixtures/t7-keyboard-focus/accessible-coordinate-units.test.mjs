import assert from "node:assert/strict";
import test from "node:test";
import { createCoordinateInspector, describeRelativeBounds } from "./accessible-coordinate-units.mjs";

const object = (id, name, x, y, width = 10, height = 10) => ({
  id,
  name,
  bounds: { x, y, width, height },
});

test("describes horizontal and vertical separation in explicit scene units", () => {
  const objects = [object("ref", "Reference", 10, 20), object("subject", "Note", 30, 0)];
  assert.equal(
    describeRelativeBounds(objects, "ref", "subject", "tiles"),
    "Note [subject] is 10 tiles right and 10 tiles above relative to Reference [ref].",
  );
});

test("identity labels distinguish objects with identical names", () => {
  const objects = [object("one", "Note", 0, 0), object("two", "Note", 20, 0)];
  assert.match(describeRelativeBounds(objects, "one", "two"), /^Note \[two\].*relative to Note \[one\]\.$/);
});

test("equal centers report alignment even when object sizes differ", () => {
  const objects = [object("ref", "A", 0, 0, 10, 10), object("subject", "B", -5, -5, 20, 20)];
  assert.equal(
    describeRelativeBounds(objects, "ref", "subject"),
    "B [subject] is center-aligned, overlapping by 10 scene units and center-aligned, overlapping by 10 scene units relative to A [ref].",
  );
});

test("fractional bounds report mathematically equal centers as aligned", () => {
  const objects = [
    object("ref", "A", 0.1, 0, 0.7, 1),
    object("subject", "B", 0, 0, 0.9, 1),
  ];
  const description = describeRelativeBounds(objects, "ref", "subject");
  assert.match(description, /center-aligned, overlapping by 0\.7 scene units/);
  assert.match(description, /aligned \(vertical centers match\)/);
  assert.doesNotMatch(description, /center 0 scene units/);
});

test("touching edges are reported without positive separation", () => {
  const objects = [object("ref", "A", 0, 0), object("subject", "B", 10, -10)];
  assert.match(describeRelativeBounds(objects, "ref", "subject"), /touching at the horizontal edge and touching at the vertical edge/);
});

test("partial containment reports overlap and center offset", () => {
  const objects = [object("ref", "Container", 0, 0, 20, 20), object("subject", "Inside", 2, 3, 4, 5)];
  assert.match(describeRelativeBounds(objects, "ref", "subject"), /overlapping by 4 scene units, with center 6 scene units left/);
  assert.match(describeRelativeBounds(objects, "ref", "subject"), /overlapping by 5 scene units, with center 4\.5 scene units above/);
});

test("negative scene coordinates preserve direction and distance", () => {
  const objects = [object("ref", "A", -30, -10), object("subject", "B", -10, -30)];
  assert.equal(
    describeRelativeBounds(objects, "ref", "subject"),
    "B [subject] is 10 scene units right and 10 scene units above relative to A [ref].",
  );
});

test("viewport metadata does not affect scene-coordinate descriptions", () => {
  const objects = [
    { ...object("ref", "A", -5, 2), viewport: { panX: 0, panY: 0, zoom: 1 } },
    { ...object("subject", "B", 15, 2), viewport: { panX: 900, panY: -80, zoom: 4 } },
  ];
  const first = describeRelativeBounds(objects, "ref", "subject");
  const changedViewport = objects.map((entry) => ({
    ...entry,
    viewport: { panX: -1200, panY: 300, zoom: 0.25 },
  }));
  assert.equal(describeRelativeBounds(changedViewport, "ref", "subject"), first);
});

test("reference can switch by identity and clears when no longer authorized", () => {
  const inspector = createCoordinateInspector();
  inspector.setObjects([object("a", "Same", 0, 0), object("b", "Same", 20, 0), object("c", "Other", 40, 0)]);
  assert.equal(inspector.setReference("a"), true);
  const fromA = inspector.describe("b");
  assert.equal(inspector.setReference("c"), true);
  const fromC = inspector.describe("b");
  assert.notEqual(fromA, fromC);
  assert.equal(inspector.referenceId, "c");
  inspector.setObjects([object("a", "Same", 0, 0), object("b", "Same", 20, 0)]);
  assert.equal(inspector.referenceId, null);
  assert.equal(inspector.describe("b"), null);
});

test("a stale requested reference clears the current reference", () => {
  const inspector = createCoordinateInspector();
  inspector.setObjects([object("a", "A", 0, 0), object("b", "B", 20, 0)]);
  inspector.setReference("a");
  assert.equal(inspector.setReference("stale"), false);
  assert.equal(inspector.referenceId, null);
  assert.equal(inspector.describe("b"), null);
});

test("rejects ambiguous IDs, invalid bounds, and unauthorized object identities", () => {
  assert.throws(() => describeRelativeBounds([object("a", "A", 0, 0), object("a", "B", 1, 1)], "a", "b"), /duplicate object id/);
  assert.throws(() => describeRelativeBounds([object("a", "A", 0, 0, -1, 1)], "a", "b"), /nonnegative size/);
  assert.throws(() => describeRelativeBounds([object("a", "A", 0, 0)], "missing", "a"), /reference object is not authorized/);
  assert.throws(() => describeRelativeBounds([object("a", "A", 0, 0)], "a", "missing"), /subject object is not authorized/);
});
