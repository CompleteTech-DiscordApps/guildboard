import assert from "node:assert/strict";
import { test } from "node:test";
import { createFakeVisualViewport } from "../support/fixture-visual-viewport.mjs";

const initial = {
  layoutWidth: 1280,
  layoutHeight: 800,
  width: 1280,
  height: 800,
  scale: 1,
  offsetLeft: 0,
  offsetTop: 0,
};

test("keeps layout dimensions separate and delivers keyboard shrink and restore in requested order", () => {
  const viewport = createFakeVisualViewport(initial);
  const seen = [];
  viewport.visualViewport.addEventListener("scroll", () =>
    seen.push(["scroll", viewport.snapshot()]),
  );
  viewport.visualViewport.addEventListener("resize", () =>
    seen.push(["resize", viewport.snapshot()]),
  );

  viewport.observe({ ...initial, height: 480 }, ["resize", "scroll"]);
  viewport.observe(initial, ["scroll", "resize"]);

  assert.equal(viewport.layout.width, 1280);
  assert.equal(viewport.layout.height, 800);
  assert.deepEqual(
    seen.map(([type]) => type),
    ["resize", "scroll", "scroll", "resize"],
  );
  assert.equal(seen[0][1].height, 480);
  assert.equal(seen[2][1].height, 800);
});

test("observes a scrolled, zoomed viewport and permits repeated unchanged observations", () => {
  const viewport = createFakeVisualViewport(initial);
  const seen = [];
  viewport.visualViewport.addEventListener("scroll", () => seen.push(viewport.snapshot()));
  viewport.visualViewport.addEventListener("resize", () => seen.push(viewport.snapshot()));
  const zoomed = { ...initial, width: 640, height: 400, scale: 2, offsetLeft: 120, offsetTop: 240 };

  viewport.observe(zoomed, ["scroll", "resize", "scroll"]);
  viewport.observe(zoomed, ["resize"]);

  assert.deepEqual(
    seen.map((value) => value.scale),
    [2, 2, 2, 2],
  );
  assert.deepEqual(
    seen.map((value) => [value.offsetLeft, value.offsetTop]),
    [
      [120, 240],
      [120, 240],
      [120, 240],
      [120, 240],
    ],
  );
});

test("invalid complete snapshots are rejected atomically without observations", () => {
  const viewport = createFakeVisualViewport(initial);
  const seen = [];
  viewport.visualViewport.addEventListener("scroll", () => seen.push("scroll"));
  viewport.visualViewport.addEventListener("resize", () => seen.push("resize"));
  const before = viewport.snapshot();

  assert.throws(
    () => viewport.observe({ ...initial, width: 0, height: 400 }, ["resize"]),
    TypeError,
  );
  assert.throws(() => viewport.observe({ ...initial, scale: Infinity }, ["scroll"]), TypeError);
  assert.throws(() => viewport.observe({ ...initial, offsetTop: -1 }, ["scroll"]), TypeError);
  assert.throws(() => viewport.observe(initial, ["scroll", "unknown"]), TypeError);
  assert.deepEqual(viewport.snapshot(), before);
  assert.deepEqual(seen, []);
});

test("listener removal during dispatch takes effect immediately and additions wait for the next event", () => {
  const viewport = createFakeVisualViewport(initial);
  const calls = [];
  let removeSecond;
  let added = false;
  viewport.visualViewport.addEventListener("scroll", () => {
    calls.push("first");
    removeSecond();
    if (!added) {
      added = true;
      viewport.visualViewport.addEventListener("scroll", () => calls.push("late"));
    }
  });
  removeSecond = viewport.visualViewport.addEventListener("scroll", () => calls.push("second"));

  viewport.observe(initial, ["scroll"]);
  viewport.observe(initial, ["scroll"]);

  assert.deepEqual(calls, ["first", "first", "late"]);
});

test("frames are independent and dispose discards queued observations", () => {
  const first = createFakeVisualViewport(initial);
  const second = createFakeVisualViewport({ ...initial, layoutWidth: 900, width: 900 });
  const seen = [];
  first.visualViewport.addEventListener("resize", () =>
    seen.push(["first", first.snapshot().height]),
  );
  second.visualViewport.addEventListener("resize", () =>
    seen.push(["second", second.snapshot().height]),
  );

  first.queue({ ...initial, height: 500 }, ["resize"]);
  second.observe({ ...initial, layoutWidth: 900, width: 900, height: 600 }, ["resize"]);
  first.dispose();
  first.flush();
  assert.throws(() => first.observe(initial, ["scroll"]), /disposed/);
  assert.deepEqual(seen, [["second", 600]]);
  assert.equal(second.snapshot().height, 600);

  second.dispose();
});

test("does not install or mutate viewport-related globals", () => {
  const keys = ["visualViewport", "innerWidth", "innerHeight"];
  const before = new Map(
    keys.map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]),
  );
  const viewport = createFakeVisualViewport(initial);
  viewport.observe({ ...initial, height: 400 }, ["resize"]);
  viewport.dispose();

  for (const key of keys)
    assert.deepEqual(Object.getOwnPropertyDescriptor(globalThis, key), before.get(key));
});
