import assert from "node:assert/strict";
import { test } from "node:test";
import { createImageDecodeDouble } from "../support/image-decode.mjs";

function fixture(overrides = {}) {
  return createImageDecodeDouble({
    "opaque-one": { width: 12, height: 8 },
    "opaque-two": { width: 20, height: 10 },
    ...overrides,
  });
}

test("decodes only scripted opaque references and tracks bitmap ownership", async (t) => {
  const decoder = fixture();
  t.after(() => assert.equal(decoder.openBitmapCount(), 0));
  const pending = decoder.decode("opaque-one");
  const [requestId] = decoder.pendingRequestIds();

  assert.equal(decoder.complete(requestId), true);
  const bitmap = await pending;
  assert.equal(bitmap.width, 12);
  assert.equal(bitmap.height, 8);
  assert.equal(bitmap.closed, false);
  assert.equal(decoder.openBitmapCount(), 1);
  assert.equal(decoder.allocatedBitmapCount(), 1);

  bitmap.close();
  assert.equal(bitmap.closed, true);
  assert.equal(bitmap.closeCount, 1);
  assert.equal(decoder.openBitmapCount(), 0);
});

test("rejects unexpected references without adding requests or allocating bitmaps", async () => {
  const decoder = fixture();
  await assert.rejects(decoder.decode("not-scripted"), { name: "TypeError" });
  await assert.rejects(decoder.decode(null), { name: "TypeError" });
  assert.deepEqual(decoder.pendingRequestIds(), []);
  assert.equal(decoder.allocatedBitmapCount(), 0);
  assert.equal(decoder.openBitmapCount(), 0);
});

test("rejects invalid dimensions before creating a request or bitmap", async () => {
  for (const dimensions of [
    { width: 0, height: 1 },
    { width: -1, height: 1 },
    { width: 1.5, height: 1 },
    { width: Number.MAX_SAFE_INTEGER + 1, height: 1 },
    { width: 1, height: Number.NaN },
  ]) {
    const decoder = fixture({ invalid: dimensions });
    await assert.rejects(decoder.decode("invalid"), { name: "RangeError" });
    assert.deepEqual(decoder.pendingRequestIds(), []);
    assert.equal(decoder.allocatedBitmapCount(), 0);
    assert.equal(decoder.openBitmapCount(), 0);
  }
});

test("two requests for one reference complete independently and in either order", async (t) => {
  const decoder = fixture();
  t.after(() => assert.equal(decoder.openBitmapCount(), 0));
  const first = decoder.decode("opaque-one");
  const second = decoder.decode("opaque-one");
  const [firstId, secondId] = decoder.pendingRequestIds();

  assert.equal(decoder.complete(secondId), true);
  const secondBitmap = await second;
  assert.equal(decoder.complete(firstId), true);
  const firstBitmap = await first;
  assert.notEqual(firstBitmap, secondBitmap);
  assert.equal(decoder.allocatedBitmapCount(), 2);

  firstBitmap.close();
  secondBitmap.close();
});

test("completion order is controlled by request id across different references", async (t) => {
  const decoder = fixture();
  t.after(() => assert.equal(decoder.openBitmapCount(), 0));
  const one = decoder.decode("opaque-one");
  const two = decoder.decode("opaque-two");
  const [oneId, twoId] = decoder.pendingRequestIds();
  assert.equal(decoder.complete(twoId), true);
  assert.equal((await two).width, 20);
  assert.equal(decoder.complete(oneId), true);
  assert.equal((await one).width, 12);
  decoder.closeAll();
  assert.equal(decoder.openBitmapCount(), 0);
});

test("a canceled request rejects immediately and closes a later successful bitmap", async () => {
  const decoder = fixture();
  const controller = new AbortController();
  const result = decoder.decode("opaque-one", { signal: controller.signal });
  const [requestId] = decoder.pendingRequestIds();
  controller.abort();
  await assert.rejects(result, { name: "AbortError" });

  assert.equal(decoder.complete(requestId), true);
  assert.deepEqual(decoder.pendingRequestIds(), []);
  assert.equal(decoder.allocatedBitmapCount(), 1);
  assert.equal(decoder.closedBitmapCount(), 1);
  assert.equal(decoder.openBitmapCount(), 0);
});

test("a failed sibling can be cleaned up without leaking its successful bitmap", async () => {
  const decoder = fixture({ failed: { width: 4, height: 3, failure: "synthetic failure" } });
  const success = decoder.decode("opaque-one");
  const failure = decoder.decode("failed");
  const ids = decoder.pendingRequestIds();
  assert.equal(decoder.complete(ids[0]), true);
  assert.equal(decoder.complete(ids[1]), true);
  const results = await Promise.allSettled([success, failure]);
  assert.equal(results[0].status, "fulfilled");
  assert.equal(results[1].status, "rejected");
  assert.equal(decoder.openBitmapCount(), 1);
  decoder.closeAll();
  assert.equal(decoder.openBitmapCount(), 0);
  assert.equal(decoder.closedBitmapCount(), 1);
});

test("repeated close calls are observable and only release ownership once", async () => {
  const decoder = fixture();
  const pending = decoder.decode("opaque-one");
  decoder.complete(decoder.pendingRequestIds()[0]);
  const bitmap = await pending;
  bitmap.close();
  bitmap.close();
  assert.equal(bitmap.closeCount, 2);
  assert.equal(decoder.closedBitmapCount(), 1);
  assert.equal(decoder.openBitmapCount(), 0);
});

test("decode instances keep request and bitmap state isolated", async () => {
  const first = fixture();
  const second = fixture();
  const firstResult = first.decode("opaque-one");
  const secondResult = second.decode("opaque-two");
  const firstId = first.pendingRequestIds()[0];
  const secondId = second.pendingRequestIds()[0];

  first.complete(firstId);
  const bitmap = await firstResult;
  assert.equal(first.openBitmapCount(), 1);
  assert.equal(second.openBitmapCount(), 0);
  assert.deepEqual(second.pendingRequestIds(), [secondId]);
  assert.equal(second.complete(firstId), false);
  assert.equal(second.complete(secondId), true);
  const secondBitmap = await secondResult;
  assert.equal(second.openBitmapCount(), 1);
  bitmap.close();
  secondBitmap.close();
  assert.equal(first.openBitmapCount(), 0);
  assert.equal(second.openBitmapCount(), 0);
});

test("failed scripts reject only when their individual request completes", async () => {
  const decoder = fixture({ failed: { width: 3, height: 2, failure: "decode failed" } });
  const result = decoder.decode("failed");
  const [requestId] = decoder.pendingRequestIds();
  assert.equal(decoder.complete(requestId), true);
  await assert.rejects(result, /decode failed/);
  assert.equal(decoder.allocatedBitmapCount(), 0);
  assert.equal(decoder.openBitmapCount(), 0);
});
