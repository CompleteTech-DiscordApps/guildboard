import assert from "node:assert/strict";
import test from "node:test";
import {
  assertFixtureOutput,
  createFixtureOutputCapture,
} from "../support/fixture-output-capture.mjs";

test("captures independent console levels in call order, including repeated entries", () => {
  const capture = createFixtureOutputCapture();
  capture.console.info("ready");
  capture.console.warn("ready");
  capture.console.info("ready");
  capture.console.error("failed");

  assert.deepEqual(capture.records, [
    { level: "info", message: "ready" },
    { level: "warn", message: "ready" },
    { level: "info", message: "ready" },
    { level: "error", message: "failed" },
  ]);
  assertFixtureOutput(capture, [
    { level: "info", message: "ready" },
    { level: "warn", message: "ready" },
    { level: "info", message: "ready" },
    { level: "error", message: "failed" },
  ]);
});

test("rejects exception and hostile object arguments without inspecting them", () => {
  let touched = 0;
  const privateMarker = "PRIVATE-EXCEPTION-MARKER";
  const exception = new Error(privateMarker);
  exception.toString = () => {
    touched++;
    throw new Error(privateMarker);
  };
  Object.defineProperty(exception, "message", {
    get() {
      touched++;
      throw new Error(privateMarker);
    },
  });
  const hostile = Object.create(null);
  Object.defineProperty(hostile, "secret", {
    get() {
      touched++;
      throw new Error(privateMarker);
    },
  });
  hostile.toString = () => {
    touched++;
    throw new Error(privateMarker);
  };

  const capture = createFixtureOutputCapture();
  assert.doesNotThrow(() => capture.console.error("diagnostic", exception));
  assert.doesNotThrow(() => capture.console.warn(hostile));
  assert.equal(touched, 0);
  assert.deepEqual(capture.records, []);
  assert.equal(capture.status().rejectedArguments, 2);
});

test("rejects oversized messages and counts records beyond capacity", () => {
  const capture = createFixtureOutputCapture({ maxRecords: 2, maxStringLength: 8 });
  capture.console.log("one");
  capture.console.info("123456789");
  capture.console.log("two");
  capture.console.log("three");

  assert.deepEqual(capture.records, [
    { level: "log", message: "one" },
    { level: "log", message: "two" },
  ]);
  assert.equal(capture.status().excessRecords, 1);
  assert.equal(capture.status().rejectedStrings, 1);
});

test("unexpected calls can fail without changing existing observations", () => {
  const capture = createFixtureOutputCapture({ failOnUnexpectedCall: true });
  assert.throws(() => capture.console.debug("unexpected"));
  assert.deepEqual(capture.records, []);
  assert.equal(capture.status().unexpectedCalls, 1);
});

test("simultaneous captures keep their records and bounds isolated", () => {
  const first = createFixtureOutputCapture({ maxRecords: 1 });
  const second = createFixtureOutputCapture({ maxRecords: 2 });
  first.console.log("first");
  second.console.error("second-a");
  first.console.log("overflow");
  second.console.error("second-b");

  assert.deepEqual(first.records, [{ level: "log", message: "first" }]);
  assert.deepEqual(second.records, [
    { level: "error", message: "second-a" },
    { level: "error", message: "second-b" },
  ]);
  assert.equal(first.status().excessRecords, 1);
  assert.equal(second.status().excessRecords, 0);
});

test("mismatch diagnostics report positions and categories without message contents", () => {
  const privateMarker = "SYNTHETIC-PRIVATE-MARKER";
  const capture = createFixtureOutputCapture();
  capture.console.error(privateMarker);

  let failure;
  try {
    assertFixtureOutput(capture, [{ level: "warn", message: "expected-safe-message" }]);
  } catch (error) {
    failure = error;
  }
  assert.ok(failure instanceof Error);
  assert.match(failure.message, /position|index/i);
  assert.match(failure.message, /level|message|unexpected|mismatch/i);
  assert.equal(failure.message.includes(privateMarker), false);
  assert.equal(failure.message.includes("expected-safe-message"), false);
});
