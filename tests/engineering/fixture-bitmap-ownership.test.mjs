import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";
import { createFixtureBitmapOwnership } from "../support/fixture-bitmap-ownership.mjs";

test("transfer declaration brands tokens with a private unique symbol", () => {
  const declaration = fs.readFileSync(
    new URL("../support/fixture-bitmap-ownership.d.mts", import.meta.url),
    "utf8",
  );

  assert.match(declaration, /declare const fixtureBitmapTransferBrand: unique symbol;/);
  assert.match(declaration, /readonly \[fixtureBitmapTransferBrand\]: true;/);
});

test("transfer invalidates the sender and the receiver can draw and close", () => {
  const owner = createFixtureBitmapOwnership({ maxBytes: 64 });
  const sender = owner.createBitmap({ width: 2, height: 2 });
  const pending = owner.transfer(sender);

  assert.throws(() => sender.draw(), /transferred/);
  const receiver = owner.receive(pending);
  assert.equal(receiver.draw(), "drawn");
  assert.equal(owner.snapshot().residentBytes, 16);
  receiver.close();
  assert.equal(owner.snapshot().residentBytes, 0);
  owner.dispose();
});

test("shared handles retain one backing allocation until every handle closes", () => {
  const owner = createFixtureBitmapOwnership({ maxBytes: 64 });
  const first = owner.createBitmap({ width: 2, height: 3 });
  const second = owner.clone(first);

  assert.deepEqual(owner.snapshot(), {
    allocationCount: 1,
    handleCount: 2,
    pendingTransferCount: 0,
    residentBytes: 24,
  });
  first.close();
  first.close();
  assert.equal(owner.snapshot().residentBytes, 24);
  second.close();
  assert.equal(owner.snapshot().residentBytes, 0);
  owner.dispose();
});

test("invalid dimensions and over-budget allocations have no side effects", () => {
  const owner = createFixtureBitmapOwnership({ maxBytes: 16 });
  const resident = owner.createBitmap({ width: 2, height: 2 });
  const before = owner.snapshot();

  for (const dimensions of [
    { width: 0, height: 1 },
    { width: 1.5, height: 1 },
    { width: Number.MAX_SAFE_INTEGER, height: 2 },
    { width: 3, height: 2 },
    { width: 2, height: 2 },
  ]) {
    assert.throws(() => owner.createBitmap(dimensions), RangeError);
    assert.deepEqual(owner.snapshot(), before);
  }
  resident.close();
  assert.equal(owner.snapshot().residentBytes, 0);
  owner.dispose();
});

test("worker exit releases pending transfers but preserves received bitmaps", () => {
  const owner = createFixtureBitmapOwnership({ maxBytes: 64 });
  const pendingSender = owner.createBitmap({ width: 2, height: 2 });
  const liveSender = owner.createBitmap({ width: 1, height: 2 });
  const pending = owner.transfer(pendingSender);
  const live = owner.receive(owner.transfer(liveSender));

  owner.workerExit();
  assert.equal(owner.snapshot().pendingTransferCount, 0);
  assert.equal(owner.snapshot().residentBytes, 8);
  assert.throws(() => owner.receive(pending), /closed/);
  assert.equal(live.draw(), "drawn");
  live.close();
  assert.equal(owner.snapshot().residentBytes, 0);
  owner.dispose();
});

test("teardown closes live receiver handles and isolates parallel instances", () => {
  const first = createFixtureBitmapOwnership({ maxBytes: 64 });
  const second = createFixtureBitmapOwnership({ maxBytes: 64 });
  const firstBitmap = first.receive(first.transfer(first.createBitmap({ width: 2, height: 2 })));
  const secondBitmap = second.receive(
    second.transfer(second.createBitmap({ width: 1, height: 1 })),
  );

  first.dispose();
  first.dispose();
  assert.equal(first.snapshot().residentBytes, 0);
  assert.throws(() => firstBitmap.draw(), /disposed|closed/);
  assert.equal(secondBitmap.draw(), "drawn");
  assert.equal(second.snapshot().residentBytes, 4);
  secondBitmap.close();
  second.dispose();
});
