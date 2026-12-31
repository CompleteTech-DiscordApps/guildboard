import assert from "node:assert/strict";
import test from "node:test";
import { computeFocusScrollChain } from "./focus-scroll-chain.mjs";

const rect = (x, y, width, height) => ({ x, y, width, height });
const axis = (offset = 0, min = 0, max = 100) => ({ offset, min, max });
const container = (id, bounds, values = {}) => ({
  id,
  rect: bounds,
  scroll: { x: axis(), y: axis(), ...values.scroll },
  fixedInsets: { top: 0, right: 0, bottom: 0, left: 0, ...values.fixedInsets },
});
const visible = (target, ancestor, epsilon = 1e-9) => {
  const left = ancestor.rect.x + ancestor.fixedInsets.left;
  const right = ancestor.rect.x + ancestor.rect.width - ancestor.fixedInsets.right;
  const top = ancestor.rect.y + ancestor.fixedInsets.top;
  const bottom = ancestor.rect.y + ancestor.rect.height - ancestor.fixedInsets.bottom;
  return target.x >= left - epsilon && target.x + target.width <= right + epsilon &&
    target.y >= top - epsilon && target.y + target.height <= bottom + epsilon;
};

function assertProjected(target, ancestors, result) {
  let projected = { ...target };
  for (const [index, step] of result.steps.entries()) {
    projected.x -= step.deltaX;
    projected.y -= step.deltaY;
    const ancestor = ancestors[index];
    if (!result.obstructions.some((item) => item.ancestorId === ancestor.id)) {
      assert.equal(visible(projected, ancestor), true, `target should fit ${ancestor.id}`);
    }
  }
  assert.deepEqual(result.target, projected);
}

test("scrolls inside out and propagates opposing axis adjustments to outer containers", () => {
  const target = rect(95, -5, 10, 10);
  const ancestors = [
    container("inner", rect(0, 0, 100, 100), {
      scroll: { x: axis(20), y: axis(20) },
    }),
    container("outer", rect(85, 5, 10, 10), {
      scroll: { x: axis(20), y: axis(20) },
    }),
  ];
  const result = computeFocusScrollChain(target, ancestors);
  assert.deepEqual(result.steps, [
    { ancestorId: "inner", deltaX: 5, deltaY: -5 },
    { ancestorId: "outer", deltaX: 5, deltaY: -5 },
  ]);
  assert.equal(result.status, "exposed");
  assertProjected(target, ancestors, result);
});

test("keeps fractional coordinates and makes the minimal exact adjustment", () => {
  const target = rect(10.25, 20.5, 5, 5);
  const ancestors = [container("panel", rect(10.5, 20, 20, 20), { scroll: { x: axis(10) } })];
  const result = computeFocusScrollChain(target, ancestors);
  assert.deepEqual(result.steps, [{ ancestorId: "panel", deltaX: -0.25, deltaY: 0 }]);
  assert.deepEqual(result.target, rect(10.5, 20.5, 5, 5));
  assertProjected(target, ancestors, result);
});

test("reports a target larger than the available viewport as unresolved", () => {
  const target = rect(0, 0, 40, 10);
  const ancestors = [container("narrow", rect(0, 0, 20, 20))];
  const result = computeFocusScrollChain(target, ancestors);
  assert.equal(result.status, "obstructed");
  assert.ok(result.obstructions.some((item) => item.reason === "target-too-large"));
});

test("reports exhausted inner scrolling while still evaluating the outer viewport", () => {
  const target = rect(110, 20, 10, 10);
  const ancestors = [
    container("inner", rect(0, 0, 100, 100), { scroll: { x: axis(5, 0, 5) } }),
    container("outer", rect(100, 0, 30, 30)),
  ];
  const result = computeFocusScrollChain(target, ancestors);
  assert.deepEqual(result.steps.map(({ deltaX, deltaY }) => [deltaX, deltaY]), [[0, 0], [0, 0]]);
  assert.ok(result.obstructions.some((item) => item.ancestorId === "inner" && item.reason === "clipping"));
  assert.equal(result.status, "obstructed");
  assertProjected(target, ancestors, result);
});

test("reports a pinned header when the fixed inset cannot be cleared", () => {
  const target = rect(10, 0, 10, 10);
  const ancestors = [
    container("page", rect(0, 0, 100, 100), {
      scroll: { y: axis(0, 0, 0) },
      fixedInsets: { top: 20 },
    }),
  ];
  const result = computeFocusScrollChain(target, ancestors);
  assert.equal(result.status, "obstructed");
  assert.ok(result.obstructions.some((item) => item.reason === "fixed-inset"));
});

test("already visible targets need no movement", () => {
  const target = rect(12, 13, 5, 6);
  const ancestors = [container("inner", rect(0, 0, 30, 30)), container("outer", rect(0, 0, 40, 40))];
  const result = computeFocusScrollChain(target, ancestors);
  assert.equal(result.status, "exposed");
  assert.deepEqual(result.steps, [
    { ancestorId: "inner", deltaX: 0, deltaY: 0 },
    { ancestorId: "outer", deltaX: 0, deltaY: 0 },
  ]);
  assertProjected(target, ancestors, result);
});

test("rejects malformed rectangles, ranges, insets and duplicate ancestors", () => {
  assert.throws(() => computeFocusScrollChain(rect(0, 0, NaN, 10), []), /invalid focus geometry/);
  assert.throws(() => computeFocusScrollChain(rect(0, 0, 10, 10), [container("bad", rect(0, 0, 10, 10), { scroll: { x: axis(5, 0, 4) } })]), /invalid focus geometry/);
  assert.throws(() => computeFocusScrollChain(rect(0, 0, 10, 10), [container("bad", rect(0, 0, 10, 10), { fixedInsets: { top: -1 } })]), /invalid focus geometry/);
  assert.throws(() => computeFocusScrollChain(rect(0, 0, 10, 10), [container("same", rect(0, 0, 10, 10)), container("same", rect(0, 0, 10, 10))]), /invalid focus geometry/);
});
