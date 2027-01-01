import assert from "node:assert/strict";
import { test } from "node:test";
import { createFixtureFileReader } from "../support/fixture-file-reader.mjs";

const bytes = (buffer) => [...new Uint8Array(buffer)];

test("reads an owned copy in caller-stepped chunks and reports progress", () => {
  const reader = createFixtureFileReader({ maxBytes: 16, chunkSize: 2 });
  const source = new Uint8Array([1, 2, 3, 4, 5]);
  const events = [];
  reader.onprogress = (event) => events.push([event.type, event.loaded, event.total]);
  reader.onload = (event) => events.push([event.type, event.loaded, event.total]);
  reader.onloadend = (event) => events.push([event.type, event.loaded, event.total]);

  reader.read(source);
  source.fill(9);
  assert.equal(reader.readyState, reader.LOADING);
  assert.equal(reader.busy, true);
  assert.equal(reader.result, null);
  assert.equal(reader.step(), true);
  assert.equal(reader.step(), true);
  assert.deepEqual(events, [
    ["progress", 2, 5],
    ["progress", 4, 5],
  ]);
  assert.equal(reader.step(), true);
  assert.deepEqual(events, [
    ["progress", 2, 5],
    ["progress", 4, 5],
    ["progress", 5, 5],
    ["load", 5, 5],
    ["loadend", 5, 5],
  ]);
  assert.equal(reader.readyState, reader.DONE);
  assert.equal(reader.busy, false);
  assert.deepEqual(bytes(reader.result), [1, 2, 3, 4, 5]);
  assert.equal(reader.error, null);
  assert.equal(reader.step(), false);
});

test("copies Buffer input into independent storage", () => {
  const reader = createFixtureFileReader({ maxBytes: 8, chunkSize: 8 });
  const source = Buffer.from([1, 2, 3]);

  reader.read(source);
  source.fill(9);
  reader.step();

  assert.deepEqual(bytes(reader.result), [1, 2, 3]);
});

test("zero-byte input completes with one zero progress event", () => {
  const reader = createFixtureFileReader({ maxBytes: 4, chunkSize: 2 });
  const events = [];
  reader.addEventListener("progress", (event) =>
    events.push([event.type, event.loaded, event.total]),
  );
  reader.addEventListener("load", (event) => events.push([event.type, event.loaded, event.total]));
  reader.addEventListener("loadend", (event) =>
    events.push([event.type, event.loaded, event.total]),
  );

  reader.read(new Uint8Array());
  assert.equal(reader.step(), true);
  assert.deepEqual(events, [
    ["progress", 0, 0],
    ["load", 0, 0],
    ["loadend", 0, 0],
  ]);
  assert.deepEqual(bytes(reader.result), []);
  assert.equal(reader.busy, false);
});

test("abort from a progress callback terminates that step without load", () => {
  const reader = createFixtureFileReader({ maxBytes: 8, chunkSize: 2 });
  const events = [];
  reader.onprogress = () => {
    events.push("progress");
    assert.equal(reader.abort(), true);
  };
  reader.onabort = (event) => {
    events.push("abort");
    assert.equal(event.loaded, 2);
    assert.equal(event.total, 3);
  };
  reader.onload = () => events.push("load");
  reader.onloadend = (event) => {
    events.push("loadend");
    assert.equal(event.loaded, 2);
  };

  reader.read(new Uint8Array([1, 2, 3]));
  reader.step();
  assert.deepEqual(events, ["progress", "abort", "loadend"]);
  assert.equal(reader.readyState, reader.DONE);
  assert.equal(reader.busy, false);
  assert.equal(reader.result, null);
  assert.equal(reader.error.name, "AbortError");
  assert.equal(reader.abort(), false);
});

test("explicit read failure exposes NotReadableError and clears busy state", () => {
  const reader = createFixtureFileReader({ maxBytes: 8, chunkSize: 2 });
  const events = [];
  reader.onerror = (event) => events.push(event.type);
  reader.onloadend = (event) => events.push(event.type);
  reader.read(new Uint8Array([1, 2, 3]));
  reader.step();

  assert.equal(reader.fail(), true);
  assert.deepEqual(events, ["error", "loadend"]);
  assert.equal(reader.readyState, reader.DONE);
  assert.equal(reader.busy, false);
  assert.equal(reader.result, null);
  assert.equal(reader.error.name, "NotReadableError");
  assert.equal(reader.fail(), false);
});

test("a second read can start in load and a late first loadend cannot clobber it", () => {
  const reader = createFixtureFileReader({ maxBytes: 8, chunkSize: 8 });
  const events = [];
  reader.onload = () => {
    events.push("first-load");
    reader.read(new Uint8Array([7, 8]));
  };
  reader.onloadend = () => {
    events.push("loadend");
    if (events.length === 2) {
      assert.equal(reader.readyState, reader.LOADING);
      assert.equal(reader.busy, true);
      assert.equal(reader.result, null);
      assert.equal(reader.error, null);
    }
  };

  reader.read(new Uint8Array([1, 2]));
  reader.step();
  assert.deepEqual(events, ["first-load", "loadend"]);
  assert.equal(reader.readyState, reader.LOADING);
  assert.equal(reader.busy, true);
  assert.equal(reader.result, null);
  reader.onload = () => events.push("second-load");
  reader.step();
  assert.deepEqual(events, ["first-load", "loadend", "second-load", "loadend"]);
  assert.deepEqual(bytes(reader.result), [7, 8]);
  assert.equal(reader.readyState, reader.DONE);
  assert.equal(reader.busy, false);
});

test("overlapping reads are rejected without changing the active read", () => {
  const reader = createFixtureFileReader({ maxBytes: 8, chunkSize: 2 });
  reader.read(new Uint8Array([1, 2, 3]));
  reader.step();
  const before = {
    readyState: reader.readyState,
    busy: reader.busy,
    result: reader.result,
    error: reader.error,
  };

  assert.throws(() => reader.read(new Uint8Array([9])), { name: "InvalidStateError" });
  assert.deepEqual(
    {
      readyState: reader.readyState,
      busy: reader.busy,
      result: reader.result,
      error: reader.error,
    },
    before,
  );
  reader.step();
  assert.deepEqual(bytes(reader.result), [1, 2, 3]);
});

test("invalid and oversized inputs are rejected before changing reader state", () => {
  const reader = createFixtureFileReader({ maxBytes: 3, chunkSize: 2 });
  assert.throws(() => reader.read([1, 2]), TypeError);
  assert.throws(() => reader.read(new Uint8Array([1, 2, 3, 4])), RangeError);
  assert.equal(reader.readyState, reader.EMPTY);
  assert.equal(reader.busy, false);
  assert.equal(reader.result, null);
  assert.equal(reader.error, null);
  assert.equal(reader.step(), false);
});

test("removing a listener prevents later notifications", () => {
  const reader = createFixtureFileReader({ maxBytes: 4, chunkSize: 4 });
  const events = [];
  const listener = () => events.push("progress");
  reader.addEventListener("progress", listener);
  reader.removeEventListener("progress", listener);
  reader.read(new Uint8Array([1]));
  reader.step();
  assert.deepEqual(events, []);
});
