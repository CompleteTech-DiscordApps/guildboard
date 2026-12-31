import assert from "node:assert/strict";
import test from "node:test";
import { createAccessibleSizeEditor } from "./accessible-size-editor.mjs";

function makeRectangle(width = 120, height = 80) {
  return { id: "rect-1", width, height };
}

function begin(options = {}) {
  const source = options.rectangle ?? makeRectangle();
  const editor = createAccessibleSizeEditor({ ...options, rectangle: source });
  editor.begin();
  return { editor, source };
}

test("named width and height fields make only an explicit tentative proposal", () => {
  const { editor, source } = begin();
  const state = editor.snapshot();
  assert.equal(state.width, "120");
  assert.equal(state.height, "80");
  editor.setField("width", "150");
  assert.equal(editor.snapshot().draft.width, 150);
  assert.equal(source.width, 120, "drafting does not mutate the source rectangle");
  const proposal = editor.apply();
  assert.equal(proposal.status, "tentative");
  assert.deepEqual(proposal.change, { id: "rect-1", width: 150, height: 80 });
  assert.match(proposal.summary, /150.*80|150 × 80/);
  assert.equal(source.width, 120, "apply returns a proposal and does not commit to the source");
  assert.equal(source.height, 80);
  assert.deepEqual(editor.snapshot().result, proposal);
});

test("proportional sizing uses the original dimensions for every edit", () => {
  const { editor } = begin();
  editor.setProportional(true);
  editor.setField("width", "121");
  assert.equal(editor.snapshot().height, "81");
  editor.setField("width", "122");
  assert.equal(editor.snapshot().height, "81", "122 × original 80/120 rounds to 81");
  editor.setField("width", "123");
  assert.equal(editor.snapshot().height, "82", "123 × original 80/120 rounds to 82");
});

test("proportional sizing handles fractional original ratios", () => {
  const { editor } = begin({ rectangle: makeRectangle(7, 3) });
  editor.setProportional(true);
  editor.setField("width", "14");
  assert.equal(editor.snapshot().height, "6");
  editor.setField("width", "9");
  assert.equal(editor.snapshot().height, "4", "9 × 3/7 rounds to 4");
});

test("invalid numbers and caller limits report errors against their own fields", () => {
  const { editor } = begin({ limits: { minWidth: 20, maxWidth: 300, minHeight: 10, maxHeight: 200 } });
  editor.setField("width", "not a number");
  let state = editor.snapshot();
  assert.match(state.errors.width, /number|valid/i);
  assert.equal(state.errors.height, null);
  assert.equal(state.errorIds.width, "width-error");
  assert.equal(state.errorIds.height, "height-error");
  assert.equal(state.canApply, false);
  editor.setField("width", "301");
  state = editor.snapshot();
  assert.match(state.errors.width, /300|limit|between/i);
  assert.equal(state.errors.height, null);
  editor.setField("width", "150");
  editor.setField("height", "9");
  state = editor.snapshot();
  assert.equal(state.errors.width, null);
  assert.match(state.errors.height, /10|limit|between/i);
  assert.equal(state.canApply, false);
});

test("begin validates original dimensions against caller and default limits", () => {
  const callerLimited = createAccessibleSizeEditor({
    rectangle: makeRectangle(120, 80),
    limits: { maxWidth: 100 },
  });
  const callerState = callerLimited.begin();
  assert.equal(callerState.status, "draft");
  assert.equal(callerState.canApply, false);
  assert.match(callerState.errors.width, /100|between/i);
  assert.equal(callerState.errors.height, null);
  assert.equal(callerLimited.apply().status, "invalid");

  const defaultLimited = createAccessibleSizeEditor({ rectangle: makeRectangle(0.5, 80) });
  const defaultState = defaultLimited.begin();
  assert.equal(defaultState.canApply, false);
  assert.match(defaultState.errors.width, /1|between/i);
  assert.equal(defaultState.errors.height, null);
  assert.equal(defaultLimited.apply().status, "invalid");
});

test("keyboard corrections clear paired errors independently before apply", () => {
  const { editor } = begin();
  editor.setField("width", "bad");
  editor.setField("height", "-3");
  let state = editor.snapshot();
  assert.ok(state.errors.width);
  assert.ok(state.errors.height);
  assert.equal(state.errorIds.width, "width-error");
  assert.equal(state.errorIds.height, "height-error");
  editor.setField("width", "180");
  state = editor.snapshot();
  assert.equal(state.errors.width, null);
  assert.ok(state.errors.height);
  editor.setField("height", "90");
  state = editor.snapshot();
  assert.equal(state.errors.height, null);
  assert.equal(state.canApply, true);
  assert.deepEqual(editor.apply().change, { id: "rect-1", width: 180, height: 90 });
});

test("cancel discards draft without returning a proposal", () => {
  const { editor } = begin();
  editor.setField("width", "200");
  assert.equal(editor.cancel().status, "cancelled");
  assert.equal(editor.snapshot().draft, null);
  assert.equal(editor.snapshot().result, null);
});

test("loss of editability during a draft prevents apply", () => {
  const { editor } = begin();
  editor.setField("width", "200");
  editor.setEditable(false);
  assert.equal(editor.snapshot().draft, null);
  assert.equal(editor.snapshot().canApply, false);
  assert.equal(editor.apply().status, "unavailable");
  assert.equal(editor.snapshot().result, null);
});

test("removal of the rectangle before apply returns no tentative change", () => {
  const { editor } = begin();
  editor.setField("width", "200");
  editor.removeRectangle();
  assert.equal(editor.apply().status, "unavailable");
  assert.equal(editor.snapshot().result, null);
});
