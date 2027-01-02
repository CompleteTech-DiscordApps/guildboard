import assert from "node:assert/strict";
import { test } from "node:test";
import { createVirtualKeyboardFixture } from "../support/fixture-virtual-keyboard.mjs";

const phone = { x: 0, y: 0, width: 390, height: 844 };
const landscape = { x: 0, y: 0, width: 844, height: 390 };
const keyboard = { x: 0, y: 544, width: 390, height: 300 };

test("opening, resizing, rotating and dismissing report overlay and shrink observations", () => {
  const fixture = createVirtualKeyboardFixture({ initialViewport: phone });
  fixture.focus("title");
  assert.equal(fixture.open({ rectangle: keyboard, mode: "overlay", viewport: phone }), true);
  assert.deepEqual(fixture.snapshot().rectangle, keyboard);
  assert.deepEqual(fixture.snapshot().viewport, phone);

  const resized = { x: 0, y: 484, width: 390, height: 360 };
  fixture.resize({ rectangle: resized, mode: "overlay", viewport: phone });
  const horizontalKeyboard = { x: 300, y: 280, width: 240, height: 110 };
  fixture.rotate({ rectangle: horizontalKeyboard, mode: "shrink", viewport: landscape });
  assert.deepEqual(fixture.snapshot().viewport, landscape);
  assert.equal(fixture.snapshot().mode, "shrink");
  assert.deepEqual(fixture.snapshot().rectangle, horizontalKeyboard);
  fixture.dismiss({ viewport: landscape });
  assert.equal(fixture.snapshot().mode, "hidden");
  assert.equal(fixture.snapshot().rectangle, null);
  assert.deepEqual(
    fixture.snapshot().history.map((entry) => entry.mode),
    ["overlay", "overlay", "shrink", "hidden"],
  );
  fixture.dispose();
});

test("tests choose callback order for each observed keyboard transition", () => {
  const fixture = createVirtualKeyboardFixture();
  const order = [];
  fixture.onFocus(() => order.push("focus"));
  fixture.onViewport(() => order.push("viewport"));
  fixture.onGeometry(() => order.push("geometry"));
  fixture.focus("first");
  order.length = 0;

  fixture.open({
    rectangle: keyboard,
    mode: "overlay",
    viewport: phone,
    order: ["geometry", "focus", "viewport"],
  });
  assert.deepEqual(order, ["geometry", "focus", "viewport"]);
  order.length = 0;
  fixture.resize({
    rectangle: keyboard,
    mode: "shrink",
    viewport: landscape,
    order: ["viewport", "geometry", "focus"],
  });
  assert.deepEqual(order, ["viewport", "geometry", "focus"]);
  fixture.dispose();
});

test("switching text fields does not imply a keyboard dismissal", () => {
  const fixture = createVirtualKeyboardFixture();
  fixture.focus("first");
  fixture.open({ rectangle: keyboard, mode: "overlay", viewport: phone });
  fixture.focus("second");
  assert.equal(fixture.snapshot().focusedTarget, "second");
  assert.equal(fixture.snapshot().mode, "overlay");
  assert.equal(fixture.snapshot().history.length, 1);
  fixture.dispose();
});

test("floating geometry, focus loss while opening, and late stale navigation events are observable", () => {
  const fixture = createVirtualKeyboardFixture();
  const floating = { x: 246, y: 380, width: 132, height: 190 };
  fixture.focus("caption");
  const opening = fixture.capture({ rectangle: floating, mode: "overlay", viewport: phone });
  fixture.blur("caption");
  assert.equal(fixture.dispatch(opening), true);
  assert.equal(fixture.snapshot().focusedTarget, null);
  assert.deepEqual(fixture.snapshot().rectangle, floating);

  const stale = fixture.capture({ rectangle: keyboard, mode: "shrink", viewport: landscape });
  fixture.navigate();
  const beforeStale = fixture.snapshot();
  assert.equal(fixture.dispatch(stale), false);
  assert.equal(fixture.dispatch(stale), false);
  assert.deepEqual(fixture.snapshot(), beforeStale);
  fixture.dispose();
});

test("duplicate dimensions are retained and geometry history stays bounded", () => {
  const fixture = createVirtualKeyboardFixture({ maxHistory: 2 });
  fixture.open({ rectangle: keyboard, mode: "overlay", viewport: phone });
  fixture.resize({ rectangle: keyboard, mode: "overlay", viewport: phone });
  fixture.resize({ rectangle: keyboard, mode: "overlay", viewport: phone });
  assert.equal(fixture.snapshot().history.length, 2);
  assert.deepEqual(fixture.snapshot().history[0].rectangle, keyboard);
  assert.deepEqual(fixture.snapshot().history[1].rectangle, keyboard);
  assert.notEqual(fixture.snapshot().history[0].sequence, fixture.snapshot().history[1].sequence);
  fixture.dispose();
});

test("teardown unsubscribes listeners and parallel fixture instances remain isolated", () => {
  const first = createVirtualKeyboardFixture();
  const second = createVirtualKeyboardFixture();
  let calls = 0;
  first.onGeometry(() => {
    calls += 1;
  });
  first.open({ rectangle: keyboard, mode: "overlay", viewport: phone });
  const foreignEvent = first.capture({ rectangle: keyboard, mode: "overlay", viewport: phone });
  first.dispose();
  first.dispose();
  assert.throws(() => first.focus("after-dispose"), /disposed/);
  assert.throws(() => first.onGeometry(() => {}), /disposed/);
  assert.equal(second.snapshot().rectangle, null);
  assert.equal(second.dispatch(foreignEvent), false);
  assert.equal(second.snapshot().history.length, 0);
  second.open({
    rectangle: { x: 30, y: 40, width: 120, height: 90 },
    mode: "overlay",
    viewport: phone,
  });
  assert.equal(calls, 1);
  assert.equal(first.snapshot().history.length, 1);
  assert.equal(second.snapshot().history.length, 1);
  second.dispose();
});

test("invalid geometry and callback orders leave fixture state untouched", () => {
  const fixture = createVirtualKeyboardFixture();
  const before = fixture.snapshot();
  assert.throws(() => fixture.open({ rectangle: { x: 0, y: 0, width: -1, height: 2 } }), TypeError);
  assert.throws(
    () => fixture.open({ rectangle: keyboard, order: ["focus", "focus", "geometry"] }),
    TypeError,
  );
  assert.deepEqual(fixture.snapshot(), before);
  fixture.open({ rectangle: keyboard, viewport: phone });
  assert.equal(fixture.snapshot().history[0].sequence, 1);
  fixture.dispose();
});

test("viewport-only resize and rotation preserve omitted geometry, while null clears it", () => {
  const fixture = createVirtualKeyboardFixture({ initialViewport: phone });
  fixture.open({ rectangle: keyboard, mode: "overlay" });

  assert.equal(fixture.resize({ viewport: landscape }), true);
  assert.deepEqual(fixture.snapshot().rectangle, keyboard);
  assert.deepEqual(fixture.snapshot().viewport, landscape);

  assert.equal(fixture.rotate({ viewport: phone }), true);
  assert.deepEqual(fixture.snapshot().rectangle, keyboard);
  assert.deepEqual(fixture.snapshot().viewport, phone);

  assert.equal(fixture.resize({ rectangle: null, viewport: landscape }), true);
  assert.equal(fixture.snapshot().rectangle, null);
  fixture.dispose();
});

test("viewport-only observations work while hidden with no keyboard rectangle", () => {
  const fixture = createVirtualKeyboardFixture({ initialViewport: phone });
  assert.equal(fixture.rotate({ viewport: landscape }), true);
  assert.deepEqual(fixture.snapshot().viewport, landscape);
  assert.equal(fixture.snapshot().rectangle, null);
  assert.equal(fixture.snapshot().mode, "hidden");
  fixture.dispose();
});

test("navigation from a callback stops the remaining callbacks of that observation", () => {
  const fixture = createVirtualKeyboardFixture();
  const delivered = [];
  fixture.onFocus((event) => {
    delivered.push(`focus:${event.generation}`);
    if (event.generation === 0) fixture.navigate();
  });
  fixture.onViewport(() => delivered.push("viewport"));
  fixture.onGeometry(() => delivered.push("geometry"));

  assert.equal(fixture.open({ rectangle: keyboard, viewport: phone }), true);
  assert.deepEqual(delivered, ["focus:0", "focus:1"]);
  assert.equal(fixture.snapshot().navigationGeneration, 1);
  assert.equal(fixture.snapshot().history.length, 1);
  fixture.dispose();
});
