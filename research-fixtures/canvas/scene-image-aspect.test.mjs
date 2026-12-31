import test from "node:test";
import assert from "node:assert/strict";
import { placeImageInScene } from "./scene-image-aspect.mjs";

function placed(image, available, ceiling) {
  const result = placeImageInScene(image, available, ceiling);
  assert.equal(result.ok, true, result.error);
  return result;
}

test("fits tall and wide images without changing aspect ratio", () => {
  const tall = placed({ width: 2, height: 5 }, { x: 3, y: 7, width: 10, height: 8 }, 4);
  assert.deepEqual(tall.placement, { x: 6.4, y: 7, width: 3.2, height: 8, scale: 1.6 });

  const wide = placed({ width: 5, height: 2 }, { x: -4, y: 6, width: 8, height: 10 }, 9);
  assert.deepEqual(wide.placement, { x: -4, y: 9.4, width: 8, height: 3.2, scale: 1.6 });
});

test("honors a fractional scale ceiling and centers inside an off-origin box", () => {
  const result = placed({ width: 7, height: 3 }, { x: -11.5, y: 20.25, width: 40, height: 25 }, 0.375);
  assert.equal(result.placement.scale, 0.375);
  assert.equal(result.placement.width, 2.625);
  assert.equal(result.placement.height, 1.125);
  assert.equal(result.placement.x, 7.1875);
  assert.equal(result.placement.y, 32.1875);
});

test("places one-pixel dimensions and extreme aspect ratios with positive extents", () => {
  const pixel = placed({ width: 1, height: 1 }, { x: 4, y: -2, width: 0.5, height: 0.25 }, 3);
  assert.deepEqual(pixel.placement, { x: 4.125, y: -2, width: 0.25, height: 0.25, scale: 0.25 });

  const extreme = placed({ width: 1, height: 1_000_000_000 }, { x: 0, y: 0, width: 100, height: 50 }, 10);
  assert.equal(extreme.placement.width, 0.00000005);
  assert.equal(extreme.placement.height, 50);
});

test("maps image pixels to scene coordinates and back repeatedly", () => {
  const result = placed({ width: 1920, height: 1080 }, { x: 137.25, y: -48.5, width: 803.3, height: 603.7 }, 0.73);
  for (const point of [
    { x: 0, y: 0 }, { x: 1920, y: 0 }, { x: 0, y: 1080 },
    { x: 1920, y: 1080 }, { x: 123.456, y: 789.012 },
  ]) {
    let mapped = point;
    for (let i = 0; i < 100; i += 1) {
      const scene = result.pixelsToScene(mapped);
      assert.equal(scene.ok, true);
      const pixels = result.sceneToPixels(scene.point);
      assert.equal(pixels.ok, true);
      mapped = pixels.point;
    }
    assert.ok(Math.abs(mapped.x - point.x) < 1e-9);
    assert.ok(Math.abs(mapped.y - point.y) < 1e-9);
  }
});

test("keeps shared asset identity outside independent placement instances", () => {
  const assetId = "synthetic-asset";
  const first = { assetId, placement: placed({ width: 4, height: 2 }, { x: 0, y: 0, width: 8, height: 8 }, 10).placement };
  const second = { assetId, placement: placed({ width: 4, height: 2 }, { x: 20, y: -5, width: 4, height: 2 }, 10).placement };

  assert.equal(first.assetId, second.assetId);
  assert.notEqual(first.placement, second.placement);
  assert.notEqual(first.placement.x, second.placement.x);
  first.placement.x = 100;
  assert.equal(second.placement.x, 20);
});

test("independently checks all placed corners stay within available bounds", () => {
  for (const [image, box, ceiling] of [
    [{ width: 13, height: 5 }, { x: -17.3, y: 9.1, width: 8.2, height: 12.7 }, 2.1],
    [{ width: 3, height: 19 }, { x: 100.5, y: -100.25, width: 31.6, height: 7.3 }, 0.63],
    [{ width: 101, height: 7 }, { x: 0.125, y: 0.875, width: 37.7, height: 21.3 }, 5],
  ]) {
    const { x, y, width, height } = placed(image, box, ceiling).placement;
    const left = box.x;
    const top = box.y;
    const right = box.x + box.width;
    const bottom = box.y + box.height;
    const independentlyComputedCorners = [
      [x, y], [x + width, y], [x, y + height], [x + width, y + height],
    ];
    for (const [cornerX, cornerY] of independentlyComputedCorners) {
      assert.ok(cornerX >= left - 1e-12 && cornerX <= right + 1e-12);
      assert.ok(cornerY >= top - 1e-12 && cornerY <= bottom + 1e-12);
    }
  }
});

test("rejects zero, negative, fractional and non-finite intrinsic dimensions", () => {
  for (const image of [
    { width: 0, height: 1 }, { width: -1, height: 2 },
    { width: 1.5, height: 2 }, { width: Infinity, height: 2 },
    { width: 2, height: NaN }, null,
  ]) {
    assert.equal(placeImageInScene(image, { x: 0, y: 0, width: 10, height: 10 }, 1).ok, false);
  }
});

test("rejects invalid boxes and scale ceilings", () => {
  for (const [box, scale] of [
    [{ x: 0, y: 0, width: 0, height: 1 }, 1],
    [{ x: NaN, y: 0, width: 1, height: 1 }, 1],
    [{ x: 0, y: 0, width: 1, height: 1 }, 0],
    [{ x: 0, y: 0, width: 1, height: 1 }, Infinity],
  ]) {
    assert.equal(placeImageInScene({ width: 1, height: 1 }, box, scale).ok, false);
  }
});

test("rejects box endpoint and mapping arithmetic overflow", () => {
  assert.equal(
    placeImageInScene({ width: 1, height: 1 }, { x: Number.MAX_VALUE, y: 0, width: Number.MAX_VALUE, height: 1 }, 1).error,
    "ARITHMETIC_OVERFLOW",
  );
  const result = placed({ width: 1, height: 1 }, { x: Number.MAX_VALUE / 4, y: 0, width: 1, height: 1 }, 1);
  assert.equal(result.pixelsToScene({ x: Number.MAX_VALUE, y: 0 }).error, "ARITHMETIC_OVERFLOW");
  assert.equal(result.sceneToPixels({ x: -Number.MAX_VALUE, y: 0 }).error, "ARITHMETIC_OVERFLOW");
});

test("rejects malformed mapping points", () => {
  const result = placed({ width: 2, height: 3 }, { x: 1, y: 2, width: 6, height: 6 }, 1);
  assert.equal(result.pixelsToScene({ x: Infinity, y: 0 }).error, "INVALID_POINT");
  assert.equal(result.sceneToPixels(null).error, "INVALID_POINT");
});
