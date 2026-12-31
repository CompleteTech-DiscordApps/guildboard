import assert from "node:assert/strict";
import test from "node:test";
import { planFocusReveal } from "./focus-reveal.mjs";

const rect = (left, top, width, height) => ({ left, top, width, height });
const container = (id, viewport, scroll, limits, insets = {}) => ({
  id,
  viewport,
  scroll,
  limits,
  insets,
});
const limits = (xMin = 0, xMax = 200, yMin = 0, yMax = 200) => ({
  x: { min: xMin, max: xMax },
  y: { min: yMin, max: yMax },
});
const view = (id = "inner", viewport = rect(0, 0, 100, 100), scroll = { x: 0, y: 0 }, bounds = limits()) =>
  container(id, viewport, scroll, bounds);

test("already visible focus returns zero deltas for each container", () => {
  assert.deepEqual(planFocusReveal({
    focusRect: rect(20, 30, 20, 10),
    containers: [view()],
  }), {
    status: "revealed",
    deltas: [{ id: "inner", x: 0, y: 0 }],
    focusRect: rect(20, 30, 20, 10),
  });
});

test("reveals both axes with the smallest inner-to-outer movements", () => {
  const result = planFocusReveal({
    focusRect: rect(92, 91, 20, 20),
    containers: [
      view("inner", rect(0, 0, 100, 100)),
      view("outer", rect(0, 0, 80, 80)),
    ],
  });
  assert.deepEqual(result, {
    status: "revealed",
    deltas: [{ id: "inner", x: 12, y: 11 }, { id: "outer", x: 20, y: 20 }],
    focusRect: rect(60, 60, 20, 20),
  });
});

test("outer movement uses the focus rectangle projected after the inner move", () => {
  const result = planFocusReveal({
    focusRect: rect(92, 20, 20, 10),
    containers: [
      view("inner", rect(0, 0, 100, 100)),
      view("outer", rect(0, 0, 90, 80)),
    ],
  });
  assert.deepEqual(result.deltas, [{ id: "inner", x: 12, y: 0 }, { id: "outer", x: 10, y: 0 }]);
  assert.deepEqual(result.focusRect, rect(70, 20, 20, 10));
});

test("fixed header and footer insets reduce the usable viewport", () => {
  const result = planFocusReveal({
    focusRect: rect(10, 5, 30, 20),
    containers: [container("outer", rect(0, 0, 100, 100), { x: 0, y: 10 }, limits(), { top: 10, bottom: 15 })],
  });
  assert.deepEqual(result.deltas, [{ id: "outer", x: 0, y: -5 }]);
  assert.deepEqual(result.focusRect, rect(10, 10, 30, 20));
});

test("fractional coordinates retain fractional minimal deltas", () => {
  const result = planFocusReveal({
    focusRect: rect(88.25, 40.5, 11.5, 9.25),
    containers: [view("inner", rect(0, 0, 100, 100))],
  });
  assert.deepEqual(result.deltas, [{ id: "inner", x: 0, y: 0 }]);
  assert.deepEqual(result.focusRect, rect(88.25, 40.5, 11.5, 9.25));
  const needsMove = planFocusReveal({
    focusRect: rect(90.25, 40.5, 11.5, 9.25),
    containers: [view("inner", rect(0, 0, 100, 100))],
  });
  assert.deepEqual(needsMove.deltas, [{ id: "inner", x: 1.75, y: 0 }]);
});

test("clamped inner scrolling that cannot reveal the focus is unresolved", () => {
  const result = planFocusReveal({
    focusRect: rect(95, 20, 20, 10),
    containers: [view("inner", rect(0, 0, 100, 100), { x: 0, y: 0 }, limits(0, 5))],
  });
  assert.deepEqual(result, { status: "unresolved", reason: "scroll-limit" });
});

test("an exhausted inner container can still be revealed by outer scrolling", () => {
  const result = planFocusReveal({
    focusRect: rect(160, 20, 20, 10),
    containers: [
      view("inner", rect(150, 0, 100, 100), { x: 0, y: 0 }, limits(0, 0)),
      view("outer", rect(0, 0, 100, 100)),
    ],
  });
  assert.deepEqual(result.deltas, [{ id: "inner", x: 0, y: 0 }, { id: "outer", x: 80, y: 0 }]);
  assert.deepEqual(result.focusRect, rect(80, 20, 20, 10));
});

test("a focus control larger than any available viewport is unresolved", () => {
  assert.deepEqual(planFocusReveal({
    focusRect: rect(0, 0, 101, 10),
    containers: [view()],
  }), { status: "unresolved", reason: "insufficient-space" });
});

test("viewport shrinkage is reflected by a newly computed plan", () => {
  const input = {
    focusRect: rect(70, 20, 20, 10),
    containers: [view("outer", rect(0, 0, 100, 80))],
  };
  assert.deepEqual(planFocusReveal(input).deltas, [{ id: "outer", x: 0, y: 0 }]);
  input.containers[0].viewport.width = 75;
  assert.deepEqual(planFocusReveal(input).deltas, [{ id: "outer", x: 15, y: 0 }]);
});

test("applying a successful plan twice produces no additional motion", () => {
  const input = {
    focusRect: rect(92, 91, 20, 20),
    containers: [view("inner", rect(0, 0, 100, 100))],
  };
  const first = planFocusReveal(input);
  assert.equal(first.status, "revealed");
  input.focusRect = first.focusRect;
  input.containers[0].scroll.x += first.deltas[0].x;
  input.containers[0].scroll.y += first.deltas[0].y;
  assert.deepEqual(planFocusReveal(input), {
    status: "revealed",
    deltas: [{ id: "inner", x: 0, y: 0 }],
    focusRect: first.focusRect,
  });
});

test("invalid geometry and scroll limits fail closed", () => {
  assert.deepEqual(planFocusReveal({ focusRect: rect(0, 0, -1, 10), containers: [view()] }), {
    status: "unresolved", reason: "invalid-input",
  });
  assert.deepEqual(planFocusReveal({ focusRect: rect(0, 0, 10, 10), containers: [view("same"), view("same")] }), {
    status: "unresolved", reason: "invalid-input",
  });
});
