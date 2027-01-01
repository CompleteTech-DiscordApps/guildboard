import assert from "node:assert/strict";
import test from "node:test";
import {
  applyRotationInput,
  cancelRotationInput,
  createRotationInput,
  editRotationInput,
  stepRotationInput,
} from "./rotation-input.mjs";

const object = (overrides = {}) => ({ id: "shape-a", version: 7, angle: 0, ...overrides });
const open = (overrides = {}) => createRotationInput({
  object: object(overrides), selectedId: "shape-a", writeAllowed: true, focusTarget: "rotate-button",
});

test("presents scene radians as degrees and applies one detached preview intent", () => {
  const session = open({ angle: Math.PI / 2 });
  assert.equal(session.value, "90");
  const edited = editRotationInput(session, "-45.5");
  const result = applyRotationInput(edited, { selectedId: "shape-a", writeAllowed: true, object: object({ angle: Math.PI / 2 }) });
  assert.equal(result.outcome, "applied");
  assert.deepEqual(result.previewIntent, {
    kind: "rotation-preview", objectId: "shape-a", baseVersion: 7, angle: -45.5 * Math.PI / 180,
  });
  assert.equal(result.focusTarget, "rotate-button");
  assert.equal(result.value, "-45.5");
});

test("presents tiny valid scene angles as parseable plain decimals", () => {
  const session = open({ angle: 2.220446049250313e-16 });
  assert.equal(session.value, "0.0000000000000127222187259");
  assert.equal(session.validity, "valid");
  assert.equal(session.ariaInvalid, false);

  const result = applyRotationInput(session, {
    selectedId: "shape-a", writeAllowed: true, object: object({ angle: 2.220446049250313e-16 }),
  });
  assert.equal(result.outcome, "applied");
  assert.equal(result.previewIntent.angle, Number(session.value) * Math.PI / 180);
});

test("formats exponent-range keyboard steps as parseable plain decimals", () => {
  const stepped = stepRotationInput(open(), 1e-7);
  assert.equal(stepped.value, "0.0000001");
  assert.equal(stepped.validity, "valid");
});

test("accepts negative angles, a full turn, and fractional keyboard steps", () => {
  const negative = applyRotationInput(editRotationInput(open(), "-90"), {
    selectedId: "shape-a", writeAllowed: true, object: object(),
  });
  assert.equal(negative.previewIntent.angle, -Math.PI / 2);
  const fullTurn = applyRotationInput(editRotationInput(open(), "360"), {
    selectedId: "shape-a", writeAllowed: true, object: object(),
  });
  assert.equal(fullTurn.previewIntent.angle, 2 * Math.PI);
  const stepped = stepRotationInput(open(), 0.25);
  assert.equal(stepped.value, "0.25");
  assert.equal(stepped.outcome, "editing");
});

test("keeps incomplete input editable and describes invalid pasted text accessibly", () => {
  const incomplete = editRotationInput(open(), "-");
  assert.equal(incomplete.value, "-");
  assert.equal(incomplete.validity, "incomplete");
  assert.equal(incomplete.ariaInvalid, false);
  const invalid = editRotationInput(open(), "ninety°");
  assert.equal(invalid.value, "ninety°");
  assert.equal(invalid.validity, "invalid");
  assert.equal(invalid.ariaInvalid, true);
  assert.match(invalid.description, /Enter an angle in degrees/);
  const refused = applyRotationInput(invalid, { selectedId: "shape-a", writeAllowed: true, object: object() });
  assert.equal(refused.outcome, "invalid");
  assert.equal("previewIntent" in refused, false);
});

test("cancel returns focus without creating a preview intent", () => {
  const result = cancelRotationInput(editRotationInput(open(), "20"));
  assert.equal(result.outcome, "cancelled");
  assert.equal(result.focusTarget, "rotate-button");
  assert.equal("previewIntent" in result, false);
});

test("changed selection, external edits, and lost write access refuse apply", () => {
  const session = editRotationInput(open(), "25");
  const changedSelection = applyRotationInput(session, {
    selectedId: "other", writeAllowed: true, object: object(),
  });
  assert.equal(changedSelection.outcome, "selection-changed");
  assert.equal("previewIntent" in changedSelection, false);

  const externalEdit = applyRotationInput(session, {
    selectedId: "shape-a", writeAllowed: true, object: object({ version: 8 }),
  });
  assert.equal(externalEdit.outcome, "external-edit");
  assert.equal("previewIntent" in externalEdit, false);

  const accessLost = applyRotationInput(session, {
    selectedId: "shape-a", writeAllowed: false, object: object(),
  });
  assert.equal(accessLost.outcome, "write-unavailable");
  assert.equal("previewIntent" in accessLost, false);
});

test("malformed increments and unauthorized or mismatched objects fail closed", () => {
  assert.equal(createRotationInput({ object: object(), selectedId: "shape-a", writeAllowed: false }).outcome, "write-unavailable");
  assert.equal(createRotationInput({ object: object(), selectedId: "other", writeAllowed: true }).outcome, "selection-changed");
  const session = open();
  assert.equal(stepRotationInput(session, 0).outcome, "invalid-step");
  assert.equal(stepRotationInput(session, Infinity).outcome, "invalid-step");
});
