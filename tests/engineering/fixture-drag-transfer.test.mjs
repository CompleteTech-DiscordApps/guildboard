import assert from "node:assert/strict";
import { test } from "node:test";
import { createFixtureDragTransfer } from "../support/fixture-drag-transfer.mjs";

const plain = "text/plain";
const rich = "application/x-guildboard-elements";

test("replacement preserves order and clearing a format frees its position", () => {
  const { writable } = createFixtureDragTransfer();
  writable.setData("Text/Plain", "first");
  writable.setData(rich, "shapes");
  writable.setData("TEXT/PLAIN", "Second");
  assert.deepEqual(writable.types, [plain, rich]);
  assert.equal(writable.getData("text/PLAIN"), "Second");

  writable.clearData("TEXT/plain");
  writable.clearData("text/missing");
  assert.deepEqual(writable.types, [rich]);
  assert.equal(writable.getData(plain), "");
  assert.equal(writable.getData(rich), "shapes");
  writable.setData(plain, "");
  assert.deepEqual(writable.types, [rich, plain]);
  writable.clearData();
  assert.deepEqual(writable.types, []);
  assert.equal(writable.getData(rich), "");
});

test("protected access exposes formats only and neither later phase can edit", () => {
  const fixture = createFixtureDragTransfer();
  const { writable } = fixture;
  writable.setData(plain, "note");
  writable.setData(rich, "shape");
  const hover = fixture.protect();
  assert.deepEqual(hover.types, [plain, rich]);
  assert.equal(hover.getData(rich), "");
  assert.equal(hover.getData(plain), "");
  assert.throws(() => hover.snapshot(), /protected/);
  assert.throws(() => writable.getData(plain), /expired/);
  assert.throws(() => writable.setData(plain, "late"), /expired/);
  assert.throws(() => fixture.protect(), /phase/);

  function denyEdits(transfer) {
    assert.throws(() => transfer.setData(plain, "changed"), /writable/);
    assert.throws(() => transfer.clearData(plain), /writable/);
    assert.throws(() => transfer.clearData(), /writable/);
  }
  denyEdits(hover);
  const drop = fixture.makeReadable();
  assert.throws(() => hover.getData(plain), /expired/);
  assert.throws(() => hover.snapshot(), /expired/);
  assert.throws(() => fixture.protect(), /phase/);
  assert.throws(() => fixture.makeReadable(), /phase/);
  denyEdits(drop);
  assert.equal(drop.getData(plain), "note");
  assert.equal(drop.getData(rich), "shape");
});

test("only detached copies survive later writes and the end of the event", () => {
  const fixture = createFixtureDragTransfer();
  fixture.writable.setData(plain, "before");
  const before = fixture.writable.snapshot();
  fixture.writable.setData(plain, "after");
  fixture.writable.setData(rich, "shape");
  const paste = fixture.makeReadable();
  const types = paste.types;
  const saved = paste.snapshot();
  fixture.end();
  fixture.end();

  assert.throws(() => paste.types, /expired/);
  assert.throws(() => paste.getData(plain), /expired/);
  assert.throws(() => paste.snapshot(), /expired/);
  assert.throws(() => fixture.makeReadable(), /phase/);
  assert.deepEqual(types, [plain, rich]);
  assert.deepEqual(before, [{ type: plain, data: "before" }]);
  assert.deepEqual(saved, [
    { type: plain, data: "after" },
    { type: rich, data: "shape" },
  ]);
  assert.throws(() => types.pop(), TypeError);
  assert.throws(() => saved.pop(), TypeError);
  assert.throws(() => {
    saved[0].data = "edited";
  }, TypeError);
});

test("a failed replacement at the shared UTF-8 limit preserves all data and space", () => {
  // Both ASCII format names, two bytes for é and four for the compass.
  const maxBytes = plain.length + rich.length + 6;
  const { writable } = createFixtureDragTransfer({ maxBytes });
  writable.setData(plain, "é");
  writable.setData(rich, "🧭");
  assert.throws(() => writable.setData("TEXT/PLAIN", "abc"), RangeError);
  assert.throws(() => writable.setData("x", ""), RangeError);
  assert.deepEqual(writable.snapshot(), [
    { type: plain, data: "é" },
    { type: rich, data: "🧭" },
  ]);

  writable.setData(plain, "ok");
  writable.setData(rich, "1");
  writable.setData(plain, "12345");
  writable.clearData(rich);
  writable.setData(plain, "a".repeat(maxBytes - plain.length));
  writable.clearData();
  writable.setData("x", "b".repeat(maxBytes - 1));
  assert.deepEqual(writable.types, ["x"]);
});

test("refuses invalid inputs without coercion or accidental clearing", () => {
  for (const maxBytes of [-1, 1.5, NaN, 1_048_577]) {
    assert.throws(() => createFixtureDragTransfer({ maxBytes }), RangeError);
  }
  const { writable } = createFixtureDragTransfer();
  writable.setData(plain, "original");
  for (const type of [undefined, null, "", " ", "bad\nformat", "x".repeat(129)]) {
    assert.throws(() => writable.setData(type, "invalid"), TypeError);
    assert.throws(() => writable.clearData(type), TypeError);
  }
  assert.throws(() => writable.setData(plain, {}), TypeError);
  assert.deepEqual(writable.snapshot(), [{ type: plain, data: "original" }]);
});

test("cancelling one transfer leaves the other transfer independent", () => {
  const first = createFixtureDragTransfer();
  const second = createFixtureDragTransfer();
  first.writable.setData(plain, "one");
  second.writable.setData(plain, "two");
  const hover = first.protect();
  first.end();
  assert.throws(() => hover.types, /expired/);
  assert.throws(() => first.makeReadable(), /phase/);
  assert.equal(second.makeReadable().getData(plain), "two");
});

test("a paste consumer prefers custom data and falls back to plain text", () => {
  function paste(transfer) {
    return transfer.getData(rich) || transfer.getData(plain);
  }

  const both = createFixtureDragTransfer();
  both.writable.setData(plain, "caption");
  both.writable.setData(rich, "shape");
  assert.equal(paste(both.makeReadable()), "shape");

  const textOnly = createFixtureDragTransfer({ maxBytes: plain.length + "caption".length });
  textOnly.writable.setData(plain, "caption");
  assert.throws(() => textOnly.writable.setData(rich, "shape"), RangeError);
  assert.equal(paste(textOnly.makeReadable()), "caption");
});

test("the format count limit still permits replacement and reuse", () => {
  const { writable } = createFixtureDragTransfer();
  for (let i = 0; i < 16; i++) writable.setData(`text/x-${i}`, "");
  assert.throws(() => writable.setData(plain, ""), RangeError);
  writable.setData("text/x-0", "updated");
  writable.clearData("text/x-1");
  writable.setData(plain, "added");
  assert.equal(writable.types.length, 16);
  assert.equal(writable.getData("text/x-0"), "updated");
  assert.equal(writable.getData(plain), "added");
});

test("zero capacity rejects even an empty representation and ending expires the writer", () => {
  const fixture = createFixtureDragTransfer({ maxBytes: 0 });
  assert.throws(() => fixture.writable.setData(plain, ""), RangeError);
  assert.deepEqual(fixture.writable.types, []);
  fixture.end();
  assert.throws(() => fixture.writable.clearData(), /expired/);
  assert.throws(() => fixture.protect(), /phase/);
});
