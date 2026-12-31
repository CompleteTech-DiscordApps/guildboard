import assert from "node:assert/strict";
import test from "node:test";
import {
  beginPositionPress,
  cancelPositionPress,
  confirmPositionStep,
  createPositionAdjustment,
  previewPositionStep,
  setPositionWriteAccess,
  typePositionText,
} from "./outline-numeric-adjustment.mjs";

const keyboard = (state, direction) => previewPositionStep(state, { direction, source: "keyboard" });
const confirmKeyboard = (state, direction) => {
  const preview = keyboard(state, direction);
  return preview.status === "preview" ? confirmPositionStep(state, preview) : { state, result: preview };
};

for (const [rawText, expectedDraft] of [["", 42], ["17.5", 42], ["101", 42], ["-1", 42], ["17", 17]]) {
  test(`raw text ${JSON.stringify(rawText)} stays separate from valid draft ${expectedDraft}`, () => {
    const initial = createPositionAdjustment({ rawText: "42", lastValidDraft: 42 });
    const next = typePositionText(initial, rawText);
    assert.equal(next.rawText, rawText);
    assert.equal(next.lastValidDraft, expectedDraft);
    if (rawText !== "17") {
      const result = keyboard(next, "increase");
      assert.equal(result.status, "unavailable");
      assert.equal(result.reason, "invalid-field-text");
      assert.equal(next.rawText, rawText);
      assert.equal(next.lastValidDraft, expectedDraft);
    }
  });
}

test("the inclusive endpoints reject only the step that would leave the range", () => {
  const atMinimum = createPositionAdjustment({ rawText: "0", lastValidDraft: 0 });
  const atMaximum = createPositionAdjustment({ rawText: "100", lastValidDraft: 100 });
  assert.equal(keyboard(atMinimum, "decrease").reason, "minimum-reached");
  assert.equal(keyboard(atMaximum, "increase").reason, "maximum-reached");
  assert.equal(keyboard(atMinimum, "increase").to, 1);
  assert.equal(keyboard(atMaximum, "decrease").to, 99);
});

test("opposing keyboard steps return to the original draft without an implicit commit", () => {
  const initial = createPositionAdjustment({ rawText: "50", lastValidDraft: 50 });
  const up = confirmKeyboard(initial, "increase");
  assert.equal(up.result.status, "drafted");
  assert.equal(up.result.committed, false);
  assert.deepEqual([up.state.rawText, up.state.lastValidDraft], ["51", 51]);
  const down = confirmKeyboard(up.state, "decrease");
  assert.deepEqual([down.state.rawText, down.state.lastValidDraft], ["50", 50]);
});

test("keyboard and a single pointer press produce identical labelled proposals and drafts", () => {
  const initial = createPositionAdjustment({ rawText: "23", lastValidDraft: 23 });
  const keyboardPreview = keyboard(initial, "increase");
  const press = beginPositionPress(initial, { direction: "increase", pointerId: 7 });
  assert.equal(press.result.status, "preview");
  assert.deepEqual(
    { label: press.result.label, from: press.result.from, to: press.result.to, valueText: press.result.valueText },
    { label: keyboardPreview.label, from: keyboardPreview.from, to: keyboardPreview.to, valueText: keyboardPreview.valueText },
  );
  assert.deepEqual([press.state.rawText, press.state.lastValidDraft], ["23", 23], "press preview does not edit the field");
  const pointerDone = confirmPositionStep(press.state, press.result, { pointerId: 7 });
  const keyboardDone = confirmPositionStep(initial, keyboardPreview);
  assert.deepEqual(pointerDone.result, { ...keyboardDone.result, source: "pointer" });
  assert.deepEqual([pointerDone.state.rawText, pointerDone.state.lastValidDraft], ["24", 24]);
  assert.deepEqual([keyboardDone.state.rawText, keyboardDone.state.lastValidDraft], ["24", 24]);
  assert.equal(pointerDone.result.focusTarget, "position-field");
});

test("a second pointer cannot start while one press is active", () => {
  const state = createPositionAdjustment({ rawText: "10", lastValidDraft: 10 });
  const first = beginPositionPress(state, { direction: "increase", pointerId: 1 });
  const second = beginPositionPress(first.state, { direction: "decrease", pointerId: 2 });
  assert.equal(second.result.reason, "press-active");
  assert.equal(second.state.activePress.pointerId, 1);
});

test("press cancellation leaves raw text and the last valid draft untouched", () => {
  const state = createPositionAdjustment({ rawText: "8", lastValidDraft: 8 });
  const press = beginPositionPress(state, { direction: "increase", pointerId: 4 });
  const cancelled = cancelPositionPress(press.state, 4);
  assert.deepEqual(cancelled.result, { status: "cancelled", source: "pointer", pointerId: 4, focusTarget: "position-field" });
  assert.equal(cancelled.state.activePress, null);
  assert.deepEqual([cancelled.state.rawText, cancelled.state.lastValidDraft], ["8", 8]);
  assert.equal(confirmPositionStep(cancelled.state, press.result, { pointerId: 4 }).result.reason, "press-mismatch");
});

test("a confirmation from another pointer preserves the active owner's press", () => {
  const initial = createPositionAdjustment({ rawText: "10", lastValidDraft: 10 });
  const press = beginPositionPress(initial, { direction: "increase", pointerId: 1 });
  const rejected = confirmPositionStep(press.state, press.result, { pointerId: 2 });
  assert.equal(rejected.result.reason, "press-mismatch");
  assert.equal(rejected.state.activePress, press.state.activePress);

  const confirmed = confirmPositionStep(rejected.state, press.result, { pointerId: 1 });
  assert.equal(confirmed.result.status, "drafted");
  assert.deepEqual([confirmed.state.rawText, confirmed.state.lastValidDraft], ["11", 11]);
});

test("a delayed confirmation from a cancelled press preserves a newer active press", () => {
  const initial = createPositionAdjustment({ rawText: "10", lastValidDraft: 10 });
  const oldPress = beginPositionPress(initial, { direction: "increase", pointerId: 1 });
  const cancelled = cancelPositionPress(oldPress.state, 1);
  const newPress = beginPositionPress(cancelled.state, { direction: "decrease", pointerId: 2 });
  const rejected = confirmPositionStep(newPress.state, oldPress.result, { pointerId: 1 });
  assert.equal(rejected.result.reason, "press-mismatch");
  assert.equal(rejected.state.activePress, newPress.state.activePress);

  const confirmed = confirmPositionStep(rejected.state, newPress.result, { pointerId: 2 });
  assert.equal(confirmed.result.status, "drafted");
  assert.deepEqual([confirmed.state.rawText, confirmed.state.lastValidDraft], ["9", 9]);
});

test("stale keyboard and tampered pointer previews preserve a held press", () => {
  const initial = createPositionAdjustment({ rawText: "10", lastValidDraft: 10 });
  const staleKeyboardPreview = keyboard(initial, "increase");
  const press = beginPositionPress(initial, { direction: "increase", pointerId: 7 });
  const staleKeyboard = confirmPositionStep(press.state, staleKeyboardPreview);
  assert.equal(staleKeyboard.result.reason, "stale-preview");
  assert.equal(staleKeyboard.state.activePress, press.state.activePress);

  const tamperedPointer = confirmPositionStep(staleKeyboard.state, { ...press.result, to: 99 }, { pointerId: 7 });
  assert.equal(tamperedPointer.result.reason, "stale-preview");
  assert.equal(tamperedPointer.state.activePress, press.state.activePress);

  const confirmed = confirmPositionStep(tamperedPointer.state, press.result, { pointerId: 7 });
  assert.equal(confirmed.result.status, "drafted");
  assert.deepEqual([confirmed.state.rawText, confirmed.state.lastValidDraft], ["11", 11]);
});

test("permission loss between preview and confirmation refuses the draft", () => {
  const initial = createPositionAdjustment({ rawText: "30", lastValidDraft: 30 });
  const preview = keyboard(initial, "increase");
  const revoked = setPositionWriteAccess(initial, false);
  const result = confirmPositionStep(revoked, preview);
  assert.equal(result.result.status, "unavailable");
  assert.equal(result.result.reason, "permission-changed");
  assert.deepEqual([result.state.rawText, result.state.lastValidDraft], ["30", 30]);
});

test("a field edit invalidates a previously returned preview", () => {
  const initial = createPositionAdjustment({ rawText: "30", lastValidDraft: 30 });
  const preview = keyboard(initial, "increase");
  const edited = typePositionText(initial, "31");
  const result = confirmPositionStep(edited, preview);
  assert.equal(result.result.reason, "stale-preview");
  assert.deepEqual([result.state.rawText, result.state.lastValidDraft], ["31", 31]);
});

test("confirmation refuses a tampered proposal even when its revision is current", () => {
  const state = createPositionAdjustment({ rawText: "30", lastValidDraft: 30 });
  const preview = keyboard(state, "increase");
  const result = confirmPositionStep(state, { ...preview, to: 99 });
  assert.equal(result.result.reason, "stale-preview");
  assert.deepEqual([result.state.rawText, result.state.lastValidDraft], ["30", 30]);
});

test("unavailable permission does not mutate the position", () => {
  const state = createPositionAdjustment({ rawText: "12", lastValidDraft: 12, writable: false });
  const before = structuredClone(state);
  const result = keyboard(state, "increase");
  assert.equal(result.reason, "write-access-unavailable");
  assert.deepEqual(state, before);
});

test("malformed requests and invalid initial drafts fail clearly", () => {
  const state = createPositionAdjustment({ rawText: "1", lastValidDraft: 1 });
  assert.equal(previewPositionStep(state, { direction: "sideways", source: "keyboard" }).reason, "invalid-request");
  assert.throws(() => createPositionAdjustment({ rawText: "1.5", lastValidDraft: 1.5 }), /whole-number draft/);
});
