import assert from "node:assert/strict";
import { test } from "node:test";

import { inspectAccessibleDescriptionLinks } from "./accessible-description-links.mjs";

const snapshot = (snapshotId, documents, boardId = "board-a") => ({ boardId, snapshotId, documents });
const document = (documentId, controls = [], targets = []) => ({ documentId, controls, targets });
const control = (id, descriptionRefs = [], errorRefs = [], invalid = false) => ({ id, descriptionRefs, errorRefs, invalid });
const target = (id, kind = "description", visuallyHidden = false) => ({ id, kind, visuallyHidden });

test("resolves ordered descriptions including explicitly referenced visually hidden help", () => {
  const findings = inspectAccessibleDescriptionLinks({ snapshots: [snapshot("initial", [document("main", [
    control("title", ["shared", "hidden-help"]),
    control("zoom", ["shared"]),
  ], [target("shared"), target("hidden-help", "description", true)])]) ] });

  assert.deepEqual(findings, []);
});

test("reports missing references, duplicate IDs, and repeated description references separately", () => {
  const findings = inspectAccessibleDescriptionLinks({ snapshots: [snapshot("initial", [document("dialog", [
    control("save", ["hint", "hint", "absent"], ["error-id"], true),
  ], [target("hint"), target("hint"), target("error-id", "error")])]) ] });

  assert.deepEqual(findings.map(({ code, referenceId, elementId }) => [code, referenceId ?? elementId]), [
    ["duplicate-id", "hint"],
    ["repeated-description", "hint"],
    ["missing-target", "absent"],
  ]);
});

test("keeps references scoped to their document and does not flag a shared hint", () => {
  const findings = inspectAccessibleDescriptionLinks({ snapshots: [snapshot("initial", [
    document("left", [control("one", ["hint"]), control("two", ["hint"])], [target("hint")]),
    document("right", [control("three", ["hint"])], []),
  ])] });

  assert.deepEqual(findings.map(({ documentId, controlId, code }) => [documentId, controlId, code]), [
    ["right", "three", "missing-target"],
  ]);
});

test("uses each replacement dialog snapshot on its own instead of resolving stale IDs across time", () => {
  const findings = inspectAccessibleDescriptionLinks({ snapshots: [
    snapshot("dialog-open", [document("settings", [control("name", ["old-help"])], [target("old-help")])]),
    snapshot("dialog-replaced", [document("settings", [control("name", ["old-help"])], [target("new-help")])]),
  ] });

  assert.deepEqual(findings.map(({ snapshotId, code, referenceId }) => [snapshotId, code, referenceId]), [
    ["dialog-replaced", "missing-target", "old-help"],
  ]);
});

test("reports an error reference left attached after correction without clearing another field's error", () => {
  const findings = inspectAccessibleDescriptionLinks({ snapshots: [
    snapshot("before-correction", [document("form", [
      control("text", [], ["text-error"], true),
      control("position", [], ["position-error"], true),
    ], [target("text-error", "error"), target("position-error", "error")])]),
    snapshot("after-text-correction", [document("form", [
      control("text", [], ["text-error"], false),
      control("position", [], ["position-error"], true),
    ], [target("text-error", "error"), target("position-error", "error")])]),
  ] });

  assert.deepEqual(findings.map(({ snapshotId, controlId, code }) => [snapshotId, controlId, code]), [
    ["after-text-correction", "text", "stale-error"],
  ]);
});

test("isolates boards even when document and element IDs are reused", () => {
  const findings = inspectAccessibleDescriptionLinks({ snapshots: [
    snapshot("same-document", [document("dialog", [control("field", ["hint"])], [target("hint")])], "board-a"),
    snapshot("same-document", [document("dialog", [control("field", ["hint"])], [])], "board-b"),
  ] });

  assert.deepEqual(findings.map(({ boardId, code }) => [boardId, code]), [["board-b", "missing-target"]]);
});

test("accepts restriction messages as descriptions and flags a reference to the wrong target kind", () => {
  const findings = inspectAccessibleDescriptionLinks({ snapshots: [snapshot("initial", [document("settings", [
    control("read-only-control", ["restriction"], ["wrong-error"], true),
  ], [target("restriction", "restriction"), target("wrong-error", "description")])])] });

  assert.deepEqual(findings.map(({ code, relation }) => [code, relation]), [["wrong-target-kind", "error"]]);
});

test("rejects malformed snapshots instead of silently dropping observations", () => {
  assert.throws(() => inspectAccessibleDescriptionLinks({ snapshots: {} }), /snapshots must be an array/);
  assert.throws(() => inspectAccessibleDescriptionLinks({ snapshots: [snapshot("initial", [document("main", [
    { id: "field", descriptionRefs: "hint", errorRefs: [], invalid: false },
  ])]) ] }), /descriptionRefs must be an array/);
  assert.throws(() => inspectAccessibleDescriptionLinks({ snapshots: [snapshot("initial", [document("main", [
    control("field", [], [], "false"),
  ])]) ] }), /invalid must be a boolean/);
});
