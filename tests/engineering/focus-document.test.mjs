import assert from "node:assert/strict";
import test from "node:test";
import { createFocusDocument } from "../support/focus-document.mjs";

test("focus attempts distinguish identity from duplicate labels and retain denials", () => {
  const document = createFocusDocument([
    { id: "first", label: "Save" },
    { id: "disabled", label: "Save", disabled: true },
    { id: "second", label: "Save" },
  ]);
  const [first, disabled, second] = document.controls();

  assert.equal(document.focus(disabled), false);
  assert.equal(document.focus(first), true);
  assert.equal(document.activeElement(), first);
  assert.equal(document.focus(second), true);
  assert.equal(document.activeElement(), second);
  assert.deepEqual(document.focusAttempts().map(({ target, focused }) => [target.id, focused]), [
    ["disabled", false],
    ["first", true],
    ["second", true],
  ]);
});

test("nested inert, hidden and disabled controls are excluded; tabindex -1 stays programmatically focusable", () => {
  const document = createFocusDocument([
    { type: "section", id: "outer", children: [
      { id: "before", label: "Before" },
      { type: "section", id: "inner", inert: true, children: [
        { id: "inert-child", label: "Inert child" },
      ] },
      { id: "hidden", label: "Hidden", hidden: true },
      { id: "disabled", label: "Disabled", disabled: true },
      { id: "programmatic", label: "Programmatic", tabIndex: -1 },
      { id: "after", label: "After" },
    ] },
  ]);
  const controls = Object.fromEntries(document.controls().map((control) => [control.id, control]));

  assert.deepEqual(document.controls().filter((control) => document.focus(control)).map(({ id }) => id), [
    "before", "programmatic", "after",
  ]);
  assert.equal(document.focus(controls["inert-child"]), false);
  assert.equal(document.focus(controls.hidden), false);
  assert.equal(document.focus(controls.disabled), false);
  assert.equal(document.focus(controls.programmatic), true);
  assert.equal(document.tab(), true);
  assert.equal(document.activeElement(), controls.after);
  assert.equal(document.tab("backward"), true);
  assert.equal(document.activeElement(), controls.before);
});

test("forward and backward sequential navigation wraps and skips tabindex minus one", () => {
  const document = createFocusDocument([
    { id: "one", label: "One" },
    { id: "programmatic", label: "Programmatic", tabIndex: -1 },
    { id: "two", label: "Two" },
  ]);
  const controls = Object.fromEntries(document.controls().map((control) => [control.id, control]));

  assert.equal(document.tab(), true);
  assert.equal(document.activeElement(), controls.one);
  assert.equal(document.tab(), true);
  assert.equal(document.activeElement(), controls.two);
  assert.equal(document.tab(), true);
  assert.equal(document.activeElement(), controls.one);
  assert.equal(document.tab("backward"), true);
  assert.equal(document.activeElement(), controls.two);
  assert.equal(document.focus(controls.programmatic), true);
  assert.equal(document.tab(), true);
  assert.equal(document.activeElement(), controls.two);
});

test("replacing a subtree detaches the active identity even when its label is reused", () => {
  const document = createFocusDocument([
    { type: "section", id: "slot", children: [{ id: "old", label: "Apply" }] },
  ]);
  const oldControl = document.controls()[0];
  const section = document.get("slot");
  assert.equal(document.focus(oldControl), true);

  const [replacement] = document.replaceChildren(section, [{ id: "new", label: "Apply" }]);
  assert.notEqual(replacement, oldControl);
  assert.equal(replacement.label, oldControl.label);
  assert.equal(document.activeElement(), null);
  assert.equal(document.focus(oldControl), false);
  assert.equal(document.focus(replacement), true);
});

test("removal during the focus handler clears the detached active node", () => {
  let document;
  let removed;
  document = createFocusDocument([
    { id: "ephemeral", label: "Open", onFocus: ({ control }) => { removed = document.remove(control); } },
    { id: "survivor", label: "Continue" },
  ]);
  const [ephemeral, survivor] = document.controls();

  assert.equal(document.focus(ephemeral), false);
  assert.equal(removed, true);
  assert.equal(document.activeElement(), null);
  assert.deepEqual(document.controls(), [survivor]);
  assert.equal(document.focus(survivor), true);
});

test("removing a section forgets its subtree and detached nodes cannot be removed twice", () => {
  const document = createFocusDocument([
    { type: "section", id: "slot", children: [
      { id: "child", label: "Child" },
      { type: "section", id: "nested", children: [{ id: "grandchild", label: "Grandchild" }] },
    ] },
  ]);
  const slot = document.get("slot");
  const child = document.get("child");
  const nested = document.get("nested");

  assert.equal(document.remove(slot), true);
  assert.equal(document.get("slot"), undefined);
  assert.equal(document.get("child"), undefined);
  assert.equal(document.get("nested"), undefined);
  assert.equal(document.get("grandchild"), undefined);
  assert.equal(document.remove(slot), false);
  assert.equal(document.remove(child), false);
  assert.equal(document.remove(nested), false);
});

test("detached sections cannot replace children or shadow live identities", () => {
  const document = createFocusDocument([
    { type: "section", id: "detached", children: [{ id: "shared", label: "Old" }] },
    { type: "section", id: "live", children: [] },
  ]);
  const detached = document.get("detached");
  const live = document.get("live");
  assert.equal(document.remove(detached), true);

  assert.throws(
    () => document.replaceChildren(detached, [{ id: "shared", label: "Shadow" }]),
    TypeError,
  );
  const [replacement] = document.replaceChildren(live, [{ id: "shared", label: "Live" }]);
  assert.equal(replacement.id, "shared");
  assert.equal(document.get("shared").label, "Live");
});

test("documents keep identities and focus state independent", () => {
  const first = createFocusDocument([{ id: "same", label: "Continue" }]);
  const second = createFocusDocument([{ id: "same", label: "Continue" }]);
  const firstControl = first.controls()[0];
  const secondControl = second.controls()[0];

  assert.notEqual(firstControl, secondControl);
  assert.equal(first.focus(firstControl), true);
  assert.equal(second.focus(firstControl), false);
  assert.equal(first.activeElement(), firstControl);
  assert.equal(second.activeElement(), null);
  assert.equal(second.focus(secondControl), true);
  assert.equal(first.focusAttempts().length, 1);
  assert.equal(second.focusAttempts().length, 2);
});

test("invalid subtree replacement leaves existing controls attached", () => {
  const document = createFocusDocument([
    { type: "section", id: "slot", children: [{ id: "stable", label: "Stable" }] },
  ]);
  const stable = document.controls()[0];

  assert.throws(() => document.replaceChildren(document.get("slot"), [
    { id: "stable", label: "Replacement" },
    { id: "duplicate", label: "Second" },
    { id: "duplicate", label: "Third" },
  ]), TypeError);
  assert.deepEqual(document.controls(), [stable]);
  assert.equal(document.get("stable"), stable);
  assert.equal(document.focus(stable), true);
});
