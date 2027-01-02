import assert from "node:assert/strict";
import test from "node:test";
import { createObjectUrlDouble } from "../../tests/support/object-url.mjs";

function createTinyPreviewConsumer(urls, decode) {
  return async (blob) => {
    const handle = urls.URL.createObjectURL(blob);
    try {
      const preview = await decode(urls.resolve(handle));
      if (urls.disposed) throw new Error("document disposed during preview");
      return preview;
    } finally {
      urls.URL.revokeObjectURL(handle);
    }
  };
}

test("allocates separate opaque handles for one native Blob and records counts only", async () => {
  const urls = createObjectUrlDouble();
  const blob = new Blob(["synthetic preview payload"], { type: "text/plain" });
  const first = urls.URL.createObjectURL(blob);
  const second = urls.URL.createObjectURL(blob);

  assert.notEqual(first, second);
  assert.match(first, /^blob:synthetic\/\d+\/\d+$/);
  assert.equal(urls.resolve(first), blob);
  assert.equal(urls.resolve(second), blob);
  assert.deepEqual(urls.stats(), {
    allocations: 2,
    resolutionAttempts: 2,
    resolutions: 2,
    revocationCalls: 0,
    revocations: 0,
    repeatedRevocations: 0,
    teardownRevocations: 0,
    outstanding: 2,
    capacity: 64,
    disposed: false,
  });
  assert.equal(JSON.stringify(urls.stats()).includes("synthetic preview payload"), false);

  urls.URL.revokeObjectURL(first);
  assert.equal(urls.resolve(first), undefined);
  urls.URL.revokeObjectURL(second);
  urls.assertNoOutstanding();
});

test("registries and observations are isolated between fake documents", () => {
  const browserUrlGlobal = globalThis.URL;
  const first = createObjectUrlDouble();
  const second = createObjectUrlDouble();
  const firstHandle = first.URL.createObjectURL(new Blob(["one"]));
  const secondHandle = second.URL.createObjectURL(new Blob(["two"]));

  assert.notEqual(firstHandle, secondHandle);
  assert.equal(second.resolve(firstHandle), undefined);
  second.URL.revokeObjectURL(firstHandle);
  assert.equal(second.resolve(secondHandle).size, 3);
  assert.equal(second.stats().outstanding, 1);
  assert.equal(second.stats().repeatedRevocations, 0);
  assert.equal(first.resolve(firstHandle).size, 3);
  assert.equal(first.stats().allocations, 1);
  assert.equal(second.stats().allocations, 1);
  assert.equal(globalThis.URL, browserUrlGlobal);
  first.dispose();
  second.URL.revokeObjectURL(secondHandle);
  second.assertNoOutstanding();
});

test("repeated revocation is harmless and disposal releases remaining allocations", () => {
  const urls = createObjectUrlDouble();
  const revoked = urls.URL.createObjectURL(new Blob(["revoked"]));
  const pending = urls.URL.createObjectURL(new Blob(["pending"]));
  urls.URL.revokeObjectURL(revoked);
  urls.URL.revokeObjectURL(revoked);

  assert.equal(urls.stats().outstanding, 1);
  assert.throws(() => urls.assertNoOutstanding(), /1 outstanding/);
  urls.dispose();
  urls.dispose();
  assert.equal(urls.resolve(pending), undefined);
  assert.deepEqual(urls.stats(), {
    allocations: 2,
    resolutionAttempts: 1,
    resolutions: 0,
    revocationCalls: 2,
    revocations: 1,
    repeatedRevocations: 1,
    teardownRevocations: 1,
    outstanding: 0,
    capacity: 64,
    disposed: true,
  });
  urls.assertNoOutstanding();
});

test("document disposal during a pending preview rejects and releases its handle", async () => {
  const urls = createObjectUrlDouble();
  let finishDecode;
  const decode = () => new Promise((resolve) => (finishDecode = resolve));
  const preview = createTinyPreviewConsumer(urls, decode)(new Blob(["image"]));

  assert.equal(urls.stats().outstanding, 1);
  urls.dispose();
  finishDecode("decoded");
  await assert.rejects(preview, /document disposed during preview/);
  assert.equal(urls.stats().outstanding, 0);
  assert.equal(urls.stats().teardownRevocations, 1);
  urls.assertNoOutstanding();
});

test("failed decoding revokes its allocation", async () => {
  const urls = createObjectUrlDouble();
  const preview = createTinyPreviewConsumer(urls, async () => {
    throw new Error("decode failed");
  });

  await assert.rejects(preview(new Blob(["invalid"])), /decode failed/);
  assert.equal(urls.stats().outstanding, 0);
  assert.equal(urls.stats().allocations, 1);
  assert.equal(urls.stats().revocations, 1);
  urls.assertNoOutstanding();
});

test("bounded capacity is reusable over repeated create and release cycles", () => {
  const urls = createObjectUrlDouble({ capacity: 2 });
  let oldestHandle;
  for (let cycle = 0; cycle < 20; cycle += 1) {
    const handles = [0, 1].map(() => urls.URL.createObjectURL(new Blob([`cycle ${cycle}`])));
    if (cycle === 0) oldestHandle = handles[0];
    assert.throws(() => urls.URL.createObjectURL(new Blob(["overflow"])), /capacity 2/);
    for (const handle of handles) urls.URL.revokeObjectURL(handle);
    urls.assertNoOutstanding();
  }
  assert.equal(urls.stats().allocations, 40);
  assert.equal(urls.stats().revocations, 40);
  assert.equal(urls.stats().outstanding, 0);
  urls.URL.revokeObjectURL(oldestHandle);
  assert.equal(urls.stats().repeatedRevocations, 1);
  urls.dispose();
});

test("invalid capacity, non-Blob input, and allocation after disposal fail clearly", () => {
  assert.throws(() => createObjectUrlDouble({ capacity: 0 }), /positive safe integer/);
  assert.throws(() => createObjectUrlDouble({ capacity: 1.5 }), /positive safe integer/);
  const urls = createObjectUrlDouble();
  assert.throws(() => urls.URL.createObjectURL({ size: 1 }), /expected a Blob/);
  urls.dispose();
  assert.throws(() => urls.URL.createObjectURL(new Blob([])), /document is disposed/);
});
