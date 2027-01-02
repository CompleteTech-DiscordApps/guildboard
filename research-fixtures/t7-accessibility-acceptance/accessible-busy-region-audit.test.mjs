import assert from "node:assert/strict";
import { test } from "node:test";

import { auditAccessibleBusyRegionTrace } from "./accessible-busy-region-audit.mjs";

const mount = (regionId) => ({ type: "mount", regionId });
const start = (regionId, operationId) => ({ type: "start", regionId, operationId });
const end = (regionId, operationId) => ({ type: "end", regionId, operationId });
const cancel = (regionId, operationId) => ({ type: "cancel", regionId, operationId });
const busy = (regionId, value) => ({ type: "busy", regionId, value });
const feedback = (regionId, available) => ({ type: "feedback", regionId, available });
const reasons = (events) => auditAccessibleBusyRegionTrace(events).findings.map(({ index, reason }) => ({ index, reason }));

test("nested regions keep independent operation and busy state", () => {
  const events = [
    mount("outer"), mount("inner"),
    start("outer", "outer-op"), busy("outer", true),
    start("inner", "inner-op"), busy("inner", true),
    end("outer", "outer-op"), busy("outer", false), feedback("outer", true),
    end("inner", "inner-op"), busy("inner", false), feedback("inner", true),
  ];
  assert.deepEqual(reasons(events), []);
});

test("out-of-order overlapping operations release final feedback after the last ending", () => {
  const events = [
    mount("region"), start("region", "first"), start("region", "second"),
    busy("region", true), end("region", "second"), end("region", "first"),
    busy("region", false), feedback("region", true),
  ];
  assert.deepEqual(reasons(events), []);
});

test("cancellation counts as an ending and permits final feedback", () => {
  const events = [
    mount("region"), start("region", "cancelled"), busy("region", true),
    cancel("region", "cancelled"), busy("region", false), feedback("region", true),
  ];
  assert.deepEqual(reasons(events), []);
});

test("duplicate endings are reported and do not change the completed state", () => {
  const events = [
    mount("region"), start("region", "op"), end("region", "op"), end("region", "op"),
    busy("region", false), feedback("region", true),
  ];
  assert.deepEqual(reasons(events), [{ index: 3, reason: "duplicate-or-unmatched-operation-ending" }]);
});

test("removal and remount under the same identifier start a fresh region instance", () => {
  const events = [
    mount("same"), start("same", "old-op"), busy("same", true), { type: "remove", regionId: "same" },
    mount("same"), start("same", "new-op"), busy("same", true), end("same", "new-op"),
    busy("same", false), feedback("same", true),
  ];
  assert.deepEqual(reasons(events), [{ index: 3, reason: "region-removed-with-running-operations" }]);
});

test("an operation still running at capture end is distinct from completed work stuck busy", () => {
  assert.deepEqual(reasons([mount("pending"), start("pending", "op")]), [
    { index: 2, reason: "operation-still-running-at-capture-end" },
  ]);
  assert.deepEqual(reasons([
    mount("stuck"), start("stuck", "op"), busy("stuck", true), end("stuck", "op"),
  ]), [{ index: 4, reason: "region-remains-busy-after-completion" }]);
});

test("clearing busy before all overlapping operations end is reported at that observation", () => {
  const events = [
    mount("region"), start("region", "one"), start("region", "two"), busy("region", true),
    end("region", "one"), busy("region", false), busy("region", true), end("region", "two"),
  ];
  assert.deepEqual(reasons(events), [
    { index: 5, reason: "region-cleared-busy-with-running-operations" },
    { index: 8, reason: "region-remains-busy-after-completion" },
  ]);
});

test("completed idle work without a final available feedback observation is reported", () => {
  assert.deepEqual(reasons([
    mount("region"), start("region", "op"), busy("region", true), end("region", "op"), busy("region", false),
    feedback("region", false),
  ]), [{ index: 6, reason: "final-feedback-not-observed-after-idle" }]);
});

test("findings contain only bounded indexes and reason strings", () => {
  const report = auditAccessibleBusyRegionTrace([
    mount("private-region-name"), start("private-region-name", "private-operation-id"),
    feedback("private-region-name", false),
  ]);
  assert.deepEqual(report, { findings: [{ index: 3, reason: "operation-still-running-at-capture-end" }] });
  assert.ok(report.findings.every(({ index, reason }) => index >= 0 && index <= 512 && typeof reason === "string"));
  assert.throws(() => auditAccessibleBusyRegionTrace(new Array(513).fill(mount("x"))), RangeError);
  assert.throws(() => auditAccessibleBusyRegionTrace([{ type: "mount", regionId: "" }]), TypeError);
});
