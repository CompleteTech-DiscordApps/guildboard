import assert from "node:assert/strict";
import test from "node:test";
import { auditFocusLoop } from "./accessible-focus-loop-audit.mjs";

const step = (from, to, options = {}) => ({
  view: "dialog", scope: "modal:share", inventory: ["first", "second", "third"],
  key: "Tab", from, to, ...options,
});
const types = (result, segment = 0) => result.segments[segment].findings.map(({ type }) => type);

test("finds a repeated forward cycle that omits an eligible control with a short witness", () => {
  const result = auditFocusLoop({ steps: [
    step("first", "second"), step("second", "first"),
    step("first", "second"), step("second", "first"),
  ] });
  assert.deepEqual(types(result), ["repeated-cycle-excludes-controls"]);
  assert.deepEqual(result.segments[0].findings[0].witness, {
    cycle: ["first", "second"], excluded: ["third"], repetitions: 2,
  });
});

test("does not report a complete intentional wrap or a one-control dialog as a dead end", () => {
  const one = auditFocusLoop({ steps: [
    step("only", "only", { inventory: ["only"] }),
  ] });
  assert.deepEqual(types(one), []);
  const full = auditFocusLoop({ steps: [
    step("first", "second"), step("second", "third"), step("third", "first"),
    step("first", "second"), step("second", "third"), step("third", "first"),
  ] });
  assert.deepEqual(types(full), []);
});

test("flags a reverse result that disagrees with a fully observed forward cycle", () => {
  const result = auditFocusLoop({ steps: [
    step("first", "second"), step("second", "third"), step("third", "first"),
    step("first", "second", { key: "Shift+Tab" }),
  ] });
  assert.deepEqual(types(result), ["backwards-inconsistent-with-forward-cycle"]);
  assert.deepEqual(result.segments[0].findings[0].witness, {
    step: 3, from: "first", expected: "third", observed: "second",
  });
});

test("reports missing key results and focus leaving the document as incomplete", () => {
  const missing = { ...step("first", "second") };
  delete missing.to;
  const result = auditFocusLoop({ steps: [missing, step("second", null)] });
  assert.deepEqual(result.segments[0].incomplete, [
    { type: "missing-key-result", step: 0, key: "Tab" },
    { type: "focus-left-document", step: 1, key: "Tab" },
  ]);
});

test("excludes disabled controls from the eligible inventory", () => {
  const result = auditFocusLoop({ steps: [
    step("first", "second", { inventory: ["first", "second", { id: "disabled", disabled: true }] }),
    step("second", "first", { inventory: ["first", "second", { id: "disabled", disabled: true }] }),
    step("first", "second", { inventory: ["first", "second", { id: "disabled", disabled: true }] }),
    step("second", "first", { inventory: ["first", "second", { id: "disabled", disabled: true }] }),
  ] });
  assert.deepEqual(types(result), []);
  assert.deepEqual(result.segments[0].inventory, ["first", "second"]);
});

test("splits observations after dynamic removal and marks both sides incomplete", () => {
  const result = auditFocusLoop({ steps: [
    step("first", "second"),
    step("second", "first", { inventory: ["first", "third"] }),
  ] });
  assert.equal(result.segments.length, 2);
  assert.equal(result.segments[0].incomplete[0].type, "inventory-or-boundary-changed");
  assert.equal(result.segments[1].incomplete[0].type, "inventory-or-boundary-changed");
  assert.deepEqual(result.segments.map(({ startStep, endStep }) => [startStep, endStep]), [[0, 0], [1, 1]]);
});

test("keeps explicitly scoped modal observations separate from document observations", () => {
  const result = auditFocusLoop({ steps: [
    step("first", "second"), step("second", "first", { scope: "document" }),
  ] });
  assert.equal(result.segments.length, 2);
  assert.equal(result.segments[0].scope, "modal:share");
  assert.equal(result.segments[1].scope, "document");
});

test("reports an explicit dead end and treats an unknown destination as incomplete", () => {
  const result = auditFocusLoop({ steps: [
    step("first", null, { outcome: "dead-end" }),
    step("second", "outside"),
  ] });
  assert.deepEqual(types(result), ["dead-end"]);
  assert.deepEqual(result.segments[0].incomplete, [
    { type: "focus-outside-inventory", step: 1, focus: "outside" },
  ]);
});

test("rejects malformed requests and duplicate inventory identities", () => {
  assert.throws(() => auditFocusLoop({ steps: [step("first", "second", { inventory: ["first", "first"] })] }), /duplicate inventory identity/);
  assert.throws(() => auditFocusLoop({ steps: [step("first", "second", { key: "ArrowDown" })] }), /Invalid key/);
  assert.throws(() => auditFocusLoop({ steps: Array(10_001).fill(step("first", "second")) }), /Invalid audit request/);
});
