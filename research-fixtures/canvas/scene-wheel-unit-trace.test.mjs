import assert from "node:assert/strict";
import test from "node:test";
import { previewWheelUnitTrace } from "./scene-wheel-unit-trace.mjs";

const trace = (observations, initialViewport = { width: 800, height: 600 }) =>
  previewWheelUnitTrace({ initialViewport, observations });

test("normalizes fractional high-resolution pixel, line, and page input equivalently", () => {
  const pixels = trace([{ type: "wheel", deltaX: 2.5, deltaY: -3.5, deltaMode: 0 }]);
  const lines = trace([{ type: "wheel", deltaX: 0.125, deltaY: -0.175, deltaMode: 1, lineSize: 20 }]);
  const pages = trace([{ type: "wheel", deltaX: 0.003125, deltaY: -0.005833333333333333, deltaMode: 2 }]);

  assert.equal(pixels.ok, true);
  assert.deepEqual(lines.preview.displacement, pixels.preview.displacement);
  assert.ok(Math.abs(pages.preview.displacement.x - 2.5) < 1e-12);
  assert.ok(Math.abs(pages.preview.displacement.y + 3.5) < 1e-12);
});

test("keeps diagonal horizontal and vertical displacements independent", () => {
  const result = trace([{ type: "wheel", deltaX: 0.5, deltaY: -0.25, deltaMode: 2 }]);

  assert.deepEqual(result.preview.steps[0].displacement, { x: 400, y: -150 });
  assert.deepEqual(result.preview.displacement, { x: 400, y: -150 });
});

test("opposite runs cancel in each axis without coupling them", () => {
  const result = trace([
    { type: "wheel", deltaX: 4.5, deltaY: -2.25, deltaMode: 0 },
    { type: "wheel", deltaX: -4.5, deltaY: 2.25, deltaMode: 0 },
  ]);

  assert.deepEqual(result.preview.displacement, { x: 0, y: 0 });
});

test("uses page dimensions measured at each ordered resize boundary", () => {
  const result = trace([
    { type: "wheel", deltaX: 1, deltaY: 1, deltaMode: 2 },
    { type: "resize", width: 1200, height: 900 },
    { type: "wheel", deltaX: 1, deltaY: 1, deltaMode: 2 },
  ]);

  assert.deepEqual(result.preview.steps.map(({ index, type, viewport }) => ({ index, type, viewport })), [
    { index: 0, type: "wheel", viewport: { width: 800, height: 600 } },
    { index: 1, type: "resize", viewport: { width: 1200, height: 900 } },
    { index: 2, type: "wheel", viewport: { width: 1200, height: 900 } },
  ]);
  assert.deepEqual(result.preview.steps[0].displacement, { x: 800, y: 600 });
  assert.deepEqual(result.preview.steps[2].displacement, { x: 1200, y: 900 });
  assert.deepEqual(result.preview.displacement, { x: 2000, y: 1500 });
});

test("matches aggregate displacement with an equivalent split sequence", () => {
  const aggregate = trace([{ type: "wheel", deltaX: 3.5, deltaY: -2.25, deltaMode: 0 }]);
  const split = trace([
    { type: "wheel", deltaX: 1.25, deltaY: -0.75, deltaMode: 0 },
    { type: "wheel", deltaX: 2.25, deltaY: -1.5, deltaMode: 0 },
  ]);

  assert.deepEqual(split.preview.displacement, aggregate.preview.displacement);
  assert.equal(split.preview.steps.length, 2);
});

test("requires line and page measurements only for nonzero axes that use them", () => {
  assert.equal(trace([{ type: "wheel", deltaX: 1, deltaY: 0, deltaMode: 1 }]).error, "MISSING_MEASUREMENT");
  assert.equal(trace([{ type: "wheel", deltaX: 0, deltaY: 1, deltaMode: 1, lineSize: 0 }]).error, "INVALID_MEASUREMENT");
  assert.equal(previewWheelUnitTrace({ observations: [{ type: "wheel", deltaX: 0, deltaY: 0, deltaMode: 2 }] }).ok, true);
  assert.equal(previewWheelUnitTrace({ observations: [{ type: "wheel", deltaX: 1, deltaY: 0, deltaMode: 2 }] }).error, "MISSING_MEASUREMENT");
  assert.equal(previewWheelUnitTrace({ observations: [{ type: "wheel", deltaX: 2, deltaY: -3, deltaMode: 0 }] }).ok, true);
  const verticalPage = trace([{ type: "wheel", deltaX: 0, deltaY: 1, deltaMode: 2 }]);
  assert.equal(verticalPage.ok, true);
  assert.deepEqual(verticalPage.preview.displacement, { x: 0, y: 600 });
  const horizontalPage = trace([{ type: "wheel", deltaX: 1, deltaY: 0, deltaMode: 2 }]);
  assert.deepEqual(horizontalPage.preview.displacement, { x: 800, y: 0 });
});

test("rejects missing and nonfinite measurements and malformed observations", () => {
  for (const input of [
    { initialViewport: {}, observations: [] },
    { initialViewport: { width: 800, height: Infinity }, observations: [] },
    { initialViewport: { width: 800, height: 600 }, observations: [{ type: "resize", width: NaN, height: 500 }] },
    { initialViewport: { width: 800, height: 600 }, observations: [{ type: "wheel", deltaX: 1, deltaY: 0, deltaMode: 1, lineSize: Infinity }] },
    { initialViewport: { width: 800, height: 600 }, observations: [{ type: "wheel", deltaX: NaN, deltaY: 0, deltaMode: 0 }] },
  ]) {
    assert.equal(previewWheelUnitTrace(input).ok, false);
  }
});

test("reports modifier gestures for caller routing without assigning a shortcut", () => {
  const result = trace([{
    type: "wheel",
    deltaX: 0,
    deltaY: 2,
    deltaMode: 0,
    modifiers: { ctrlKey: true },
  }]);

  assert.equal(result.preview.steps[0].modifierGesture, true);
  assert.deepEqual(result.preview.steps[0].modifiers, {
    altKey: false, ctrlKey: true, metaKey: false, shiftKey: false,
  });
  assert.deepEqual(result.preview.steps[0].displacement, { x: 0, y: 2 });
  assert.equal("action" in result.preview.steps[0], false);
});

test("does not mutate frozen source data and returns detached previews", () => {
  const source = Object.freeze({
    initialViewport: Object.freeze({ width: 800, height: 600 }),
    observations: Object.freeze([
      Object.freeze({ type: "wheel", deltaX: 2, deltaY: -3, deltaMode: 0 }),
      Object.freeze({ type: "resize", width: 1000, height: 700 }),
    ]),
  });
  const result = previewWheelUnitTrace(source);

  assert.equal(result.ok, true);
  assert.notEqual(result.preview.steps, source.observations);
  assert.notEqual(result.preview.steps[0].viewport, source.initialViewport);
  assert.notEqual(result.preview.displacement, source.initialViewport);
  assert.deepEqual(source.initialViewport, { width: 800, height: 600 });
  assert.deepEqual(source.observations[0], { type: "wheel", deltaX: 2, deltaY: -3, deltaMode: 0 });
  result.preview.steps[0].viewport.width = 1;
  assert.equal(source.initialViewport.width, 800);
});

test("bounds synthetic observation count and wheel magnitude", () => {
  const many = Array.from({ length: 257 }, () => ({ type: "wheel", deltaX: 0, deltaY: 0, deltaMode: 0 }));
  assert.equal(trace(many).error, "INVALID_OBSERVATIONS");
  assert.equal(trace([{ type: "wheel", deltaX: 1_000_001, deltaY: 0, deltaMode: 0 }]).error, "INVALID_WHEEL");
});
