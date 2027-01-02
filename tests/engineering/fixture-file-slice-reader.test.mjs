import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { createFixtureFileSliceReader } from "../support/fixture-file-slice-reader.mjs";

const bytes = Uint8Array.from({ length: 24 }, (_, index) => index + 3);

describe("fixture file slice reader", () => {
  test("matches Blob slice endpoints, including negative, clamped, and empty ranges", async () => {
    const source = createFixtureFileSliceReader(bytes);
    const ranges = [
      [undefined, undefined],
      [0, 0],
      [4, 13],
      [-8, -2],
      [-100, 4],
      [17, 100],
      [100, 120],
      [-2, -9],
      [9, 3],
    ];

    for (const [start, end] of ranges) {
      const actualSlice = source.slice(start, end);
      const expectedBlob = new Blob([bytes]).slice(start, end);
      assert.equal(actualSlice.byteLength, expectedBlob.size);
      assert.deepEqual(await actualSlice.read(), new Uint8Array(await expectedBlob.arrayBuffer()));
    }
    assert.equal(source.bytesReturned, ranges.reduce((total, [start, end]) => {
      return total + new Blob([bytes]).slice(start, end).size;
    }, 0));
  });

  test("reconstructs adjacent slices and counts overlapping reads as returned bytes", async () => {
    const source = createFixtureFileSliceReader(bytes);
    const left = await source.slice(0, 8).read();
    const right = await source.slice(8).read();
    assert.deepEqual([...left, ...right], [...bytes]);
    assert.deepEqual(await source.slice(5, 14).read(), bytes.slice(5, 14));
    assert.equal(source.bytesReturned, 24 + 9);
  });

  test("keeps nested slices immutable and isolates original and returned array mutations", async () => {
    const original = Uint8Array.from([10, 20, 30, 40, 50, 60]);
    const source = createFixtureFileSliceReader(original);
    const nested = source.slice(1, 6).slice(1, 4);
    original.fill(0);

    const first = await nested.read();
    assert.deepEqual(first, Uint8Array.from([30, 40, 50]));
    first.fill(255);
    assert.deepEqual(await nested.read(), Uint8Array.from([30, 40, 50]));
    assert.equal(source.bytesReturned, 6);
  });

  test("a scripted failure and an aborted delayed read return no bytes", async () => {
    const source = createFixtureFileSliceReader(bytes);
    const failure = new Error("synthetic range failure");
    source.failRead(1, failure);
    await assert.rejects(source.slice(1, 5).read(), (error) => error === failure);
    assert.equal(source.bytesReturned, 0);

    const delayed = source.deferRead(2);
    const controller = new AbortController();
    const pending = source.slice(2, 9).read({ signal: controller.signal });
    await delayed.started;
    controller.abort();
    await assert.rejects(pending, { name: "AbortError" });
    delayed.release();
    assert.equal(source.bytesReturned, 0);
  });

  test("concurrent reads may complete in reverse order and count only resolved bytes", async () => {
    const source = createFixtureFileSliceReader(bytes);
    const firstGate = source.deferRead(1);
    const secondGate = source.deferRead(2);
    const first = source.slice(0, 5).read();
    const second = source.slice(10, 18).read();
    await Promise.all([firstGate.started, secondGate.started]);

    secondGate.release();
    assert.deepEqual(await second, bytes.slice(10, 18));
    assert.equal(source.bytesReturned, 8);
    firstGate.release();
    assert.deepEqual(await first, bytes.slice(0, 5));
    assert.equal(source.bytesReturned, 13);
  });
});
