import assert from "node:assert/strict";
import { test } from "node:test";
import { createFixtureForm } from "../support/fixture-form-submit.mjs";

test("captures successful named controls in document order, including repeated names and checkbox state", () => {
  const form = createFixtureForm([
    { type: "text", name: "tag", value: "first" },
    { type: "text", name: "ignored-disabled", value: "x", disabled: true },
    { type: "checkbox", name: "flag", value: "yes", checked: false },
    { type: "text", name: "tag", value: "second" },
    { type: "checkbox", name: "flag", value: "yes", checked: true },
    { type: "text", name: "", value: "unnamed" },
    { type: "submit", name: "action", value: "save" },
  ]);
  const result = form.submit({ submitter: 6 });

  assert.deepEqual(result.entries, [
    { name: "tag", value: "first" },
    { name: "tag", value: "second" },
    { name: "flag", value: "yes" },
    { name: "action", value: "save" },
  ]);
  assert.equal(result.defaultPrevented, false);
});

test("rejects a disabled or unrelated submitter before dispatching callbacks", () => {
  let submitCalls = 0;
  let defaultCalls = 0;
  const form = createFixtureForm(
    [
      { type: "submit", name: "save", value: "save", disabled: true },
      { type: "button", name: "help", value: "help" },
    ],
    {
      onSubmit() {
        submitCalls += 1;
      },
      defaultAction() {
        defaultCalls += 1;
      },
    },
  );

  assert.throws(() => form.submit({ submitter: 0 }), TypeError);
  assert.throws(() => form.submit({ submitter: 1 }), TypeError);
  assert.equal(submitCalls, 0);
  assert.equal(defaultCalls, 0);
});

test("runs the supplied default action only when the submit callback does not prevent it", () => {
  const actions = [];
  const allowed = createFixtureForm([{ type: "text", name: "title", value: "draft" }], {
    defaultAction(event) {
      assert.equal("preventDefault" in event, false);
      actions.push(event.entries);
    },
  });
  const allowedResult = allowed.submit();
  assert.equal(allowedResult.defaultPrevented, false);
  assert.deepEqual(actions, [[{ name: "title", value: "draft" }]]);

  const canceled = createFixtureForm([{ type: "text", name: "title", value: "blocked" }], {
    onSubmit(event) {
      event.preventDefault();
    },
    defaultAction() {
      actions.push("should not run");
    },
  });
  const canceledResult = canceled.submit();
  assert.equal(canceledResult.defaultPrevented, true);
  assert.equal(actions.length, 1);
});

test("keeps entries detached when a callback changes controls before the default action", () => {
  let captured;
  const form = createFixtureForm(
    [
      { type: "text", name: "title", value: "before" },
      { type: "checkbox", name: "approved", value: "yes", checked: true },
    ],
    {
      onSubmit() {
        form.setControl(0, { value: "during" });
        form.setControl(1, { checked: false });
      },
      defaultAction(event) {
        captured = event.entries;
      },
    },
  );

  const result = form.submit();
  assert.deepEqual(result.entries, [
    { name: "title", value: "before" },
    { name: "approved", value: "yes" },
  ]);
  assert.deepEqual(captured, result.entries);
  assert.ok(Object.isFrozen(result.entries));
  assert.ok(Object.isFrozen(result.entries[0]));
  assert.throws(() => (result.entries[0].value = "changed"), TypeError);
  assert.deepEqual(form.submit().entries, [{ name: "title", value: "during" }]);
});

test("reset restores each control's initial value, disabled state and checked state", () => {
  const form = createFixtureForm([
    { type: "text", name: "title", value: "initial" },
    { type: "checkbox", name: "notify", value: "yes", checked: true },
    { type: "text", name: "locked", value: "fixed", disabled: true },
  ]);
  form.setControl(0, { value: "changed" });
  form.setControl(1, { checked: false });
  form.setControl(2, { disabled: false });
  form.reset();

  assert.deepEqual(form.submit().entries, [
    { name: "title", value: "initial" },
    { name: "notify", value: "yes" },
  ]);
});

test("rejects explicitly undefined changes without changing control state", () => {
  const form = createFixtureForm([
    { type: "text", name: "title", value: "initial" },
    { type: "text", name: "locked", value: "fixed", disabled: true },
  ]);

  assert.throws(() => form.setControl(0, { value: undefined }), TypeError);
  assert.throws(() => form.setControl(1, { disabled: undefined }), TypeError);
  assert.deepEqual(form.submit().entries, [{ name: "title", value: "initial" }]);
});

test("keeps two forms with shared field names isolated", () => {
  const first = createFixtureForm([{ type: "text", name: "decision", value: "approve" }]);
  const second = createFixtureForm([{ type: "text", name: "decision", value: "deny" }]);

  first.setControl(0, { value: "hold" });
  assert.deepEqual(first.submit().entries, [{ name: "decision", value: "hold" }]);
  assert.deepEqual(second.submit().entries, [{ name: "decision", value: "deny" }]);
});

test("does not infer a keyboard convention and uses the explicitly supplied submitter", () => {
  let received;
  const form = createFixtureForm(
    [
      { type: "submit", name: "moderation", value: "approve" },
      { type: "submit", name: "moderation", value: "deny" },
    ],
    {
      onSubmit(event) {
        received = event.submitter;
      },
    },
  );

  form.submit({ submitter: 1 });
  assert.deepEqual(received, { index: 1, name: "moderation", value: "deny" });
  assert.deepEqual(form.submit().entries, []);
});
