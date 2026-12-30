import assert from "node:assert/strict";
import { test } from "node:test";
import { createTestClock } from "../support/clock.mjs";
import { createSlowReader } from "../support/slow-reader.mjs";

const encode = (value) => new TextEncoder().encode(value);

test("a frame larger than byte credit remains pending until later clock drains", async () => {
  const clock = createTestClock();
  const reader = createSlowReader({ clock, drainDelayMs: 5 });
  const frame = encode("frame-larger-than-credit");
  const write = reader.write(frame);

  assert.equal(reader.pendingBytes(), frame.byteLength);
  assert.deepEqual(reader.capturedBytes(), new Uint8Array());
  reader.grantCredit(4);
  assert.equal(clock.pendingCount(), 1);
  clock.advanceBy(4);
  assert.equal(reader.pendingBytes(), frame.byteLength);
  clock.advanceBy(1);
  assert.equal(reader.pendingBytes(), frame.byteLength - 4);
  assert.deepEqual(reader.capturedBytes(), frame.subarray(0, 4));

  reader.grantCredit(frame.byteLength - 4);
  clock.advanceBy(5);
  await write;
  assert.equal(reader.pendingBytes(), 0);
  assert.deepEqual(reader.capturedBytes(), frame);
  assert.equal(clock.pendingCount(), 0);
});

test("withheld drains retain zero-credit and multibyte writes byte-exactly", async () => {
  const clock = createTestClock();
  const reader = createSlowReader({ clock, withheld: true, drainDelayMs: 2 });
  const frame = encode("A🙂B");
  const write = reader.write(frame);

  reader.grantCredit(0);
  clock.advanceBy(20);
  assert.equal(reader.pendingBytes(), frame.byteLength);
  assert.equal(clock.pendingCount(), 0);
  assert.deepEqual(reader.capturedBytes(), new Uint8Array());

  reader.grantCredit(2);
  reader.withholdDrains(false);
  clock.advanceBy(2);
  assert.equal(reader.pendingBytes(), frame.byteLength - 2);
  assert.deepEqual(reader.capturedBytes(), frame.subarray(0, 2));
  reader.grantCredit(frame.byteLength - 2);
  clock.advanceBy(2);
  await write;
  assert.deepEqual(reader.capturedBytes(), frame);
  assert.equal(reader.capturedBytes().byteLength, frame.byteLength);
});

test("readers drain independently at different scheduled speeds", async () => {
  const clock = createTestClock();
  const slow = createSlowReader({ clock, drainDelayMs: 10 });
  const fast = createSlowReader({ clock, drainDelayMs: 2 });
  const slowFrame = encode("slow-reader");
  const fastFrame = encode("healthy-reader");
  const slowWrite = slow.write(slowFrame);
  const fastWrite = fast.write(fastFrame);

  slow.grantCredit(slowFrame.byteLength);
  fast.grantCredit(fastFrame.byteLength);
  clock.advanceBy(2);
  await fastWrite;
  assert.equal(fast.pendingBytes(), 0);
  assert.equal(slow.pendingBytes(), slowFrame.byteLength);
  assert.deepEqual(fast.capturedBytes(), fastFrame);
  assert.deepEqual(slow.capturedBytes(), new Uint8Array());
  clock.advanceBy(8);
  await slowWrite;
  assert.equal(slow.pendingBytes(), 0);
  assert.deepEqual(slow.capturedBytes(), slowFrame);
});

test("close rejects a partially consumed write and cancels its pending drain", async () => {
  const clock = createTestClock();
  const reader = createSlowReader({ clock, drainDelayMs: 3 });
  const frame = encode("close-mid-write");
  const closed = new Error("closed during test");
  const write = reader.write(frame);
  reader.grantCredit(4);
  clock.advanceBy(3);

  assert.equal(reader.pendingBytes(), frame.byteLength - 4);
  assert.deepEqual(reader.capturedBytes(), frame.subarray(0, 4));
  reader.grantCredit(1);
  assert.equal(clock.pendingCount(), 1);
  assert.equal(reader.close(closed), frame.byteLength - 4);
  await assert.rejects(write, (error) => error === closed);
  assert.equal(reader.isClosed(), true);
  assert.equal(reader.pendingBytes(), 0);
  assert.equal(reader.availableCreditBytes(), 0);
  assert.equal(clock.pendingCount(), 0);
  assert.throws(() => reader.grantCredit(1), /closed/u);
  assert.equal(await reader.close(), 0);
});

test("a stalled reader is bounded and can be cleaned up without stalling a healthy reader", async () => {
  const clock = createTestClock();
  const stalled = createSlowReader({ clock, maxPendingBytes: 8, maxCaptureBytes: 3, withheld: true });
  const healthy = createSlowReader({ clock, drainDelayMs: 1 });
  const stalledWrite = stalled.write(encode("stalled!"));
  const healthyFrame = encode("ok");
  const healthyWrite = healthy.write(healthyFrame);

  await assert.rejects(stalled.write(encode("x")), /capacity/u);
  healthy.grantCredit(healthyFrame.byteLength);
  clock.advanceBy(1);
  await healthyWrite;
  assert.deepEqual(healthy.capturedBytes(), healthyFrame);
  assert.equal(stalled.pendingBytes(), 8);
  assert.equal(healthy.pendingBytes(), 0);

  stalled.grantCredit(8);
  stalled.withholdDrains(false);
  clock.advanceBy(1);
  await stalledWrite;
  assert.deepEqual(stalled.capturedBytes(), encode("sta"));
  assert.equal(stalled.capturedByteCount(), 3);
  assert.equal(stalled.omittedCaptureBytes(), 5);
  assert.equal(stalled.pendingBytes(), 0);
});

test("invalid bounds and over-credit fail without changing reader state", () => {
  const clock = createTestClock();
  assert.throws(() => createSlowReader({ clock, maxCaptureBytes: -1 }), RangeError);
  assert.throws(() => createSlowReader({ clock, drainDelayMs: -1 }), RangeError);
  const reader = createSlowReader({ clock, maxCreditBytes: 2 });
  assert.throws(() => reader.grantCredit(3), /credit capacity/u);
  assert.equal(reader.availableCreditBytes(), 0);
  assert.equal(reader.pendingBytes(), 0);
  assert.throws(() => reader.grantCredit(0.5), RangeError);
});
