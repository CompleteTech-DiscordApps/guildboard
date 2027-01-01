import assert from "node:assert/strict";
import { test } from "node:test";
import { createFixturePointerCoordinates } from "../support/fixture-pointer-coordinates.mjs";

test("maps a toolbar rectangle through a bordered, scrolled panel to the top surface", () => {
  const fixture = createFixturePointerCoordinates();
  const panel = fixture.createSpace({
    parent: fixture.top,
    offsetX: 100,
    offsetY: 50,
    borderLeft: 2,
    borderTop: 3,
    scrollX: 10,
    scrollY: 20,
  });
  const toolbar = fixture.createSpace({ parent: panel, offsetX: 30, offsetY: 40 });

  assert.deepEqual(fixture.measureRect(toolbar, { x: 4, y: 5, width: 20, height: 8 }), {
    x: 126,
    y: 78,
    width: 20,
    height: 8,
  });
  fixture.dispose();
});

test("retains fractional scale and maps a clipped synthetic touch target", () => {
  const fixture = createFixturePointerCoordinates();
  const panel = fixture.createSpace({ parent: fixture.top, offsetX: 12, offsetY: 8, scaleX: 1.25, scaleY: 0.8 });
  const touchTarget = fixture.createSpace({ parent: panel, offsetX: -4, offsetY: 2 });
  const target = fixture.measureRect(touchTarget, { x: 0, y: 0, width: 16, height: 16 });
  const panelBounds = fixture.measureRect(panel, { x: 0, y: 0, width: 40, height: 20 });

  assert.deepEqual({ x: target.x, y: target.y, width: target.width }, { x: 7, y: 9.6, width: 20 });
  assert.ok(Math.abs(target.height - 12.8) < 1e-12);
  assert.deepEqual(panelBounds, { x: 12, y: 8, width: 50, height: 16 });
  assert.ok(target.x < panelBounds.x); // The fixture reports coordinates; it does not perform clipping.
  fixture.dispose();
});

test("translates a point between sibling spaces through their shared top surface", () => {
  const fixture = createFixturePointerCoordinates();
  const left = fixture.createSpace({ parent: fixture.top, offsetX: 10, offsetY: 20, scaleX: 2, scaleY: 2 });
  const right = fixture.createSpace({ parent: fixture.top, offsetX: 70, offsetY: 8, scaleX: 0.5, scaleY: 0.5 });

  assert.deepEqual(fixture.translatePoint(left, right, { x: 5, y: 6 }), { x: -100, y: 48 });
  fixture.dispose();
});

test("moving or detaching a subtree leaves earlier rectangle snapshots unchanged", () => {
  const fixture = createFixturePointerCoordinates();
  const first = fixture.createSpace({ parent: fixture.top, offsetX: 10, offsetY: 5 });
  const second = fixture.createSpace({ parent: fixture.top, offsetX: 90, offsetY: 40 });
  const child = fixture.createSpace({ parent: first, offsetX: 2, offsetY: 3 });
  const grandchild = fixture.createSpace({ parent: child, offsetX: 1, offsetY: 2 });
  const before = fixture.measureRect(grandchild, { x: 1, y: 1, width: 4, height: 5 });

  fixture.moveSpace(child, { parent: second, offsetX: 8, offsetY: 9 });
  const afterMove = fixture.measureRect(grandchild, { x: 1, y: 1, width: 4, height: 5 });
  fixture.detachSpace(child);

  assert.deepEqual(before, { x: 14, y: 11, width: 4, height: 5 });
  assert.deepEqual(afterMove, { x: 100, y: 52, width: 4, height: 5 });
  assert.deepEqual(before, { x: 14, y: 11, width: 4, height: 5 });
  assert.throws(() => fixture.measureRect(grandchild, { x: 0, y: 0, width: 1, height: 1 }), /disconnected/);
  fixture.moveSpace(child, { parent: first, offsetX: 2, offsetY: 3 });
  assert.deepEqual(fixture.measureRect(grandchild, { x: 0, y: 0, width: 1, height: 1 }), {
    x: 13,
    y: 10,
    width: 1,
    height: 1,
  });
  fixture.dispose();
});

test("rejects cycles, excessive depth, disconnected translation, and invalid scales", () => {
  const fixture = createFixturePointerCoordinates({ maxDepth: 3 });
  const a = fixture.createSpace({ parent: fixture.top });
  const b = fixture.createSpace({ parent: a });
  const c = fixture.createSpace({ parent: b });
  assert.throws(() => fixture.createSpace({ parent: c }), /depth/);
  assert.throws(() => fixture.moveSpace(a, { parent: b }), /cycles/);
  assert.throws(() => fixture.createSpace({ parent: fixture.top, scaleX: 0 }), /scaleX/);
  assert.throws(() => fixture.createSpace({ parent: fixture.top, scaleX: -1 }), /scaleX/);
  assert.throws(() => fixture.createSpace({ parent: fixture.top, scaleY: Infinity }), /scaleY/);
  const detached = fixture.createSpace({ parent: fixture.top });
  fixture.detachSpace(detached);
  assert.throws(() => fixture.translatePoint(detached, fixture.top, { x: 0, y: 0 }), /disconnected/);
  const huge = fixture.createSpace({ parent: fixture.top, offsetX: Number.MAX_VALUE, scaleX: 2 });
  assert.throws(
    () => fixture.measureRect(huge, { x: Number.MAX_VALUE, y: 0, width: 0, height: 0 }),
    /nonfinite/,
  );
  fixture.dispose();
});

test("teardown during measurement fails closed and preserves prior snapshots", () => {
  const fixture = createFixturePointerCoordinates();
  const child = fixture.createSpace({ parent: fixture.top, offsetX: 7, offsetY: 9 });
  const snapshot = fixture.measureRect(child, { x: 1, y: 2, width: 3, height: 4 });
  const rect = {
    get x() {
      fixture.detachSpace(child);
      return 0;
    },
    y: 0,
    width: 2,
    height: 2,
  };

  assert.throws(() => fixture.measureRect(child, rect), /disconnected/);
  assert.deepEqual(snapshot, { x: 8, y: 11, width: 3, height: 4 });
  fixture.dispose();
});
