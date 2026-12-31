import assert from "node:assert/strict";
import test from "node:test";
import { placeOrientedImageInScene } from "./canvas-image-orientation.mjs";

const raw = { width: 3, height: 2, pixelState: "raw", orientation: 1 };
const box = { x: -5, y: -8, width: 6, height: 6 };

// Expected rows for the synthetic source ABC / DEF in orientation order.
const layouts = [
  ["ABC", "DEF"],
  ["CBA", "FED"],
  ["FED", "CBA"],
  ["DEF", "ABC"],
  ["AD", "BE", "CF"],
  ["DA", "EB", "FC"],
  ["FC", "EB", "DA"],
  ["CF", "BE", "AD"],
];
const corners = {
  A: { x: 0, y: 0 }, C: { x: 3, y: 0 },
  D: { x: 0, y: 2 }, F: { x: 3, y: 2 },
};

function placed(image, available = box, maxScale = 10) {
  const result = placeOrientedImageInScene(image, available, maxScale);
  assert.equal(result.ok, true, result.error);
  return result;
}

function pointAt(result, x, y) {
  assert.equal(result.ok, true, result.error);
  assert.ok(Math.abs(result.point.x - x) < 1e-12, `expected x=${x}, got ${result.point.x}`);
  assert.ok(Math.abs(result.point.y - y) < 1e-12, `expected y=${y}, got ${result.point.y}`);
}

for (const [index, rows] of layouts.entries()) {
  const orientation = index + 1;
  const width = rows[0].length;
  const height = rows.length;
  const left = width === 3 ? -5 : -4;
  const top = height === 3 ? -8 : -7;
  const expected = { x: left, y: top, width: width * 2, height: height * 2, scale: 2 };

  test(`orientation ${orientation} maps labelled centers and outer edges in both directions`, () => {
    const map = placed({ ...raw, orientation });
    assert.deepEqual(map.placement, expected);
    for (const [row, labels] of rows.entries()) {
      for (const [column, label] of [...labels].entries()) {
        const source = "ABCDEF".indexOf(label);
        const x = source % 3;
        const y = Math.floor(source / 3);
        const cx = left + 2 * column + 1;
        const cy = top + 2 * row + 1;
        pointAt(map.pixelCenterToScene({ x, y }), cx, cy);
        pointAt(map.pixelsToScene({ x: x + 0.5, y: y + 0.5 }), cx, cy);
        pointAt(map.sceneToPixels({ x: cx, y: cy }), x + 0.5, y + 0.5);

        const corner = corners[label];
        if (!corner) continue;
        const sx = left + (column === 0 ? 0 : width * 2);
        const sy = top + (row === 0 ? 0 : height * 2);
        pointAt(map.pixelsToScene(corner), sx, sy);
        pointAt(map.sceneToPixels({ x: sx, y: sy }), corner.x, corner.y);
      }
    }
  });

  test(`normalized pixels keep their axes and order with orientation tag ${orientation}`, () => {
    const map = placed({ width, height, orientation, pixelState: "normalized" });
    assert.deepEqual(map.placement, expected);
    pointAt(map.pixelsToScene({ x: 0, y: height }), left, top + height * 2);
    pointAt(map.pixelCenterToScene({ x: 1, y: 0 }), left + 3, top + 1);
    pointAt(map.sceneToPixels({ x: left + 1, y: top + 1 }), 0.5, 0.5);
  });

  test(`orientation ${orientation} preserves aspect and containment at fractional scale`, () => {
    const bounds = { x: -12.7, y: -8.1, width: 2.3, height: 2.6 };
    const map = placed({ ...raw, orientation }, bounds);
    const p = map.placement;
    assert.ok(Math.abs(p.width / p.height - width / height) < 1e-12);
    assert.equal(p.scale, Math.min(2.3 / width, 2.6 / height));
    assert.ok(p.x >= bounds.x && p.y >= bounds.y);
    assert.ok(p.x + p.width <= bounds.x + bounds.width + 1e-12);
    assert.ok(p.y + p.height <= bounds.y + bounds.height + 1e-12);
    const sample = map.pixelsToScene({ x: 1.25, y: 0.375 });
    assert.equal(sample.ok, true);
    pointAt(map.sceneToPixels(sample.point), 1.25, 0.375);
    const corner = map.sceneToPixels({ x: p.x + p.width, y: p.y + p.height });
    assert.deepEqual(corner, { ok: true, point: corners[rows.at(-1).at(-1)] });
  });
}

test("a single pixel stays centered under every transform and a fractional scale cap", () => {
  for (let orientation = 1; orientation <= 8; orientation++) {
    const map = placed({ ...raw, width: 1, height: 1, orientation }, box, 0.375);
    assert.equal(map.placement.scale, 0.375);
    pointAt(map.pixelCenterToScene({ x: 0, y: 0 }), -2, -5);
    pointAt(map.sceneToPixels({ x: -2, y: -5 }), 0.5, 0.5);
  }
});

function rejects(result, error) {
  assert.deepEqual(result, { ok: false, error });
}

test("requires an explicit pixel state and integer tag even for normalized pixels", () => {
  for (const pixelState of [undefined, null, false, "decoded", "RAW"]) {
    rejects(placeOrientedImageInScene({ ...raw, pixelState }, box, 1), "INVALID_PIXEL_STATE");
  }
  for (const pixelState of ["raw", "normalized"]) {
    for (const orientation of [undefined, null, true, 0, -1, 9, 1.5, "6", NaN, Infinity]) {
      const result = placeOrientedImageInScene({ ...raw, pixelState, orientation }, box, 1);
      rejects(result, "INVALID_ORIENTATION");
    }
  }
});

test("retains placement validation and rejects scene extents lost to rounding", () => {
  for (const image of [null, { ...raw, height: 0 }, { ...raw, width: 2.3, orientation: 6 }]) {
    rejects(placeOrientedImageInScene(image, box, 1), "INVALID_IMAGE_DIMENSIONS");
  }
  rejects(placeOrientedImageInScene(raw, null, 1), "INVALID_AVAILABLE_RECTANGLE");
  rejects(placeOrientedImageInScene(raw, box, 0), "INVALID_SCALE_CEILING");
  rejects(placeOrientedImageInScene(raw, { ...box, x: 1e30 }, 1), "ARITHMETIC_OVERFLOW");
});

test("rejects invalid samples and scene padding without changing the map", () => {
  const map = placed(Object.freeze({ ...raw, orientation: 7 }), Object.freeze({ ...box }));
  for (const [x, y] of [[-0.01, 1], [3.01, 1], [2, -0.01], [2, 2.01]]) {
    rejects(map.pixelsToScene({ x, y }), "OUT_OF_BOUNDS");
  }
  for (const [x, y] of [[-1, 0], [0, -1], [3, 0], [0, 2]]) {
    rejects(map.pixelCenterToScene({ x, y }), "OUT_OF_BOUNDS");
  }
  rejects(map.pixelCenterToScene({ x: 0.5, y: 0 }), "INVALID_POINT");
  for (const [x, y] of [[-4.01, -5], [0.01, -5], [-2, -8.01], [-2, -1.99]]) {
    rejects(map.sceneToPixels({ x, y }), "OUT_OF_BOUNDS");
  }
  for (const sample of [null, {}, { x: NaN, y: 1 }, { x: 1, y: Infinity }, { x: "0", y: 0 }]) {
    rejects(map.pixelsToScene(sample), "INVALID_POINT");
    rejects(map.pixelCenterToScene(sample), "INVALID_POINT");
    rejects(map.sceneToPixels(sample), "INVALID_POINT");
  }
  pointAt(map.pixelsToScene({ x: 1, y: 0.25 }), -0.5, -4);
  pointAt(map.sceneToPixels({ x: -0.5, y: -4 }), 1, 0.25);
});

test("rejects placement if a pixel center would round onto an outer edge", () => {
  const pixel = { ...raw, width: 1, height: 1 };
  const bounds = { x: 2 ** 52, y: 0, width: 1, height: 1 };
  rejects(placeOrientedImageInScene(pixel, bounds, 1), "ARITHMETIC_OVERFLOW");
  rejects(placeOrientedImageInScene(pixel, box, Number.MIN_VALUE), "ARITHMETIC_OVERFLOW");
});

const strip = { ...raw, width: 4, height: 1 };
const oddOrigin = 2 ** 52 + 1;

test("rejects centers that round to the same interior column boundary", () => {
  const bounds = { x: oddOrigin, y: 0, width: 4, height: 1 };
  rejects(placeOrientedImageInScene(strip, bounds, 1), "ARITHMETIC_OVERFLOW");
});

test("rejects the same collision on the displayed rows after transposition", () => {
  const bounds = { x: 0, y: oddOrigin, width: 1, height: 4 };
  rejects(placeOrientedImageInScene({ ...strip, orientation: 5 }, bounds, 1), "ARITHMETIC_OVERFLOW");
});

test("checks both ends of the axis and the spacing between centers and cell edges", () => {
  for (const [x, scale] of [
    [-oddOrigin - 4, 1],
    [oddOrigin / 2, 0.5],
    [oddOrigin, 1.5], // Distinct centers, but some coincide with mapped edges.
    [2 ** 52 - 0.5, 2], // Spacing doubles inside the strip.
  ]) {
    const bounds = { x, y: 0, width: 4 * scale, height: scale };
    const image = { ...strip, pixelState: "normalized", orientation: 6 };
    rejects(placeOrientedImageInScene(image, bounds, scale), "ARITHMETIC_OVERFLOW");
  }
});

test("rejects lost half pixels in very large source coordinates and scaled offsets", () => {
  for (const [width, scale] of [[2 ** 52 + 1, 1], [2 ** 52 - 1, 1.5]]) {
    const bounds = { x: 0, y: 0, width: width * scale, height: scale };
    rejects(placeOrientedImageInScene({ ...strip, width }, bounds, scale), "ARITHMETIC_OVERFLOW");
  }
});

test("keeps exactly representable half steps at a large odd origin", () => {
  const map = placed({ ...strip, orientation: 2 }, { x: oddOrigin, y: 0, width: 8, height: 2 }, 2);
  for (let x = 0; x < strip.width; x++) {
    const center = map.pixelCenterToScene({ x, y: 0 });
    pointAt(center, oddOrigin + 7 - 2 * x, 1);
    pointAt(map.sceneToPixels(center.point), x + 0.5, 0.5);
  }
});

test("preserves pixel identity on large grids and at borderline fractional scales", () => {
  for (const [x, width, scale] of [
    [0, 2 ** 52, 1], // The last exactly representable half step below 2 ** 52.
    [oddOrigin, 2 ** 20, 3],
    [oddOrigin, 4, 1.9375],
  ]) {
    const bounds = { x, y: 0, width: width * scale, height: scale };
    const map = placed({ ...strip, width, orientation: 2 }, bounds, scale);
    for (const i of [0, 1, width - 2, width - 1]) {
      const center = map.pixelCenterToScene({ x: i, y: 0 });
      const column = width - 1 - i;
      assert.ok(x + column * scale < center.point.x);
      assert.ok(center.point.x < x + (column + 1) * scale);
      const source = map.sceneToPixels(center.point);
      assert.ok(i < source.point.x && source.point.x < i + 1);
    }
  }
});
