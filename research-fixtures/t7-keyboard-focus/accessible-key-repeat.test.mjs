import assert from "node:assert/strict";
import test from "node:test";
import { createKeyboardGestureDriver } from "./accessible-key-repeat.mjs";

const controls = (...entries) => entries.map(([id, enabled = true]) => ({ id, enabled }));
const navigation = (direction) => ({ type: "navigate", direction });
const activation = { type: "activate" };
const setup = (options) => createKeyboardGestureDriver(options);
const keydown = (driver, key, command, extra = {}) => driver.observe({ type: "keydown", key, command, ...extra });

test("repeated navigation advances through enabled controls and skips disabled targets", () => {
  const driver = setup();
  driver.observe({ type: "focus-change", contextId: "toolbar", focusedId: "one", controls: controls(["one"], ["disabled", false], ["three"]) });

  assert.deepEqual(keydown(driver, "ArrowRight", navigation("next")), { status: "moved", focusedId: "three" });
  assert.deepEqual(keydown(driver, "ArrowRight", navigation("next"), { repeat: true }), { status: "no-move", reason: "no-enabled-target", focusedId: "three" });
  assert.equal(driver.getState().focusedId, "three");
});

test("held activation emits one local action and cannot activate a replacement after focus changes", () => {
  const driver = setup();
  driver.observe({ type: "focus-change", contextId: "form", focusedId: "save", controls: controls(["save"], ["dialog-close"]) });
  const actions = [];

  const first = keydown(driver, "Enter", activation);
  if (first.action) actions.push(first.action.targetId);
  assert.deepEqual(first, { status: "activated", focusedId: "save", action: { type: "activate", targetId: "save" } });

  driver.observe({ type: "focus-change", contextId: "dialog", focusedId: "dialog-close", controls: controls(["dialog-close"]) });
  const repeated = keydown(driver, "Enter", activation, { repeat: true });
  if (repeated.action) actions.push(repeated.action.targetId);

  assert.deepEqual(repeated, { status: "ignored", reason: "sequence-stopped", focusedId: "dialog-close" });
  assert.deepEqual(actions, ["save"]);
});

const menu = { type: "focus-change", contextId: "menu", focusedId: "a", controls: controls(["a"], ["b"], ["c"]) };
const oversizedOutline = {
  type: "focus-change",
  contextId: "outline",
  focusedId: "row-0",
  controls: Array.from({ length: 513 }, (_, index) => ({ id: `row-${index}`, enabled: true })),
};

for (const [reason, replacement] of [
  ["an overlong context ID", { ...menu, contextId: "x".repeat(129) }],
  ["too many controls in the same context", { ...oversizedOutline, contextId: menu.contextId }],
  ["a removed menu target", { ...menu, focusedId: "b", controls: controls(["a"], ["c"]) }],
  ["too many controls in a new context", oversizedOutline],
  ["duplicate controls", { ...oversizedOutline, controls: controls(["row-0"], ["row-0"]) }],
  ["an invalid focus ID", { ...oversizedOutline, controls: controls(["row-0"]), focusedId: "" }],
  ["a missing target", { ...oversizedOutline, controls: controls(["row-1"]) }],
]) {
  test(`rejecting ${reason} prevents use of the old menu until valid focus returns`, () => {
    const driver = setup();
    driver.observe(menu);
    assert.equal(keydown(driver, "ArrowDown", navigation("next")).focusedId, "b");

    const rejected = driver.observe(replacement);
    assert.deepEqual(keydown(driver, "Enter", activation), { status: "ignored", reason: "no-context", focusedId: null });
    assert.deepEqual(rejected, { status: "ignored", reason: "invalid-focus", focusedId: null });
    assert.equal(driver.getState().contextId, null);
    assert.deepEqual(keydown(driver, "ArrowDown", navigation("next"), { repeat: true }),
      { status: "ignored", reason: "sequence-stopped", focusedId: null });

    driver.observe({
      ...oversizedOutline,
      contextId: "x".repeat(128),
      controls: oversizedOutline.controls.slice(0, 512),
    });
    driver.observe({ type: "keyup", key: "Enter" });
    assert.deepEqual(keydown(driver, "Enter", activation).action, { type: "activate", targetId: "row-0" });
  });

  test(`held navigation stays stopped on return to the menu after rejecting ${reason}`, () => {
    const driver = setup();
    driver.observe(menu);
    assert.equal(keydown(driver, "ArrowDown", navigation("next")).focusedId, "b");
    driver.observe(replacement);
    driver.observe({ ...menu, focusedId: "b" });

    assert.deepEqual(keydown(driver, "ArrowDown", navigation("next"), { repeat: true }),
      { status: "ignored", reason: "sequence-stopped", focusedId: "b" });
    driver.observe({ type: "keyup", key: "ArrowDown" });
    assert.deepEqual(keydown(driver, "ArrowDown", navigation("next")), { status: "moved", focusedId: "c" });
  });
}

test("blur releases held keys when keyup is missing and a fresh press works", () => {
  const driver = setup();
  driver.observe({ type: "focus-change", contextId: "outline", focusedId: "a", controls: controls(["a"], ["b"]) });
  assert.equal(keydown(driver, "Enter", activation).status, "activated");
  driver.observe({ type: "blur" });
  driver.observe({ type: "focus-change", contextId: "outline", focusedId: "b", controls: controls(["a"], ["b"]) });
  assert.equal(keydown(driver, "Enter", activation).status, "activated");
});

test("blur clears unfinished IME composition so activation and navigation work after refocus", () => {
  const driver = setup();
  const focus = { type: "focus-change", contextId: "outline", focusedId: "a", controls: controls(["a"], ["b"]) };
  driver.observe(focus);
  driver.observe({ type: "composition", active: true });
  driver.observe({ type: "blur" });
  assert.equal(driver.getState().composing, false);

  driver.observe(focus);
  assert.deepEqual(keydown(driver, "Enter", activation), { status: "activated", focusedId: "a", action: { type: "activate", targetId: "a" } });
  assert.deepEqual(keydown(driver, "ArrowDown", navigation("next")), { status: "moved", focusedId: "b" });
});

test("simultaneous keys keep independent held sequences", () => {
  const driver = setup();
  driver.observe({ type: "focus-change", contextId: "outline", focusedId: "a", controls: controls(["a"], ["b"], ["c"]) });
  assert.equal(keydown(driver, "ArrowDown", navigation("next")).focusedId, "b");
  assert.equal(keydown(driver, "Enter", activation).action.targetId, "b");
  assert.equal(keydown(driver, "ArrowDown", navigation("next"), { repeat: true }).focusedId, "c");
  assert.equal(keydown(driver, "Enter", activation, { repeat: true }).status, "ignored");
});

test("disabled activation targets do not act and remain consumed until release", () => {
  const driver = setup();
  driver.observe({ type: "focus-change", contextId: "toolbar", focusedId: "locked", controls: controls(["locked", false]) });
  assert.deepEqual(keydown(driver, "Space", activation), { status: "ignored", reason: "disabled-target", focusedId: "locked" });
  driver.observe({ type: "focus-change", contextId: "toolbar", focusedId: "enabled", controls: controls(["enabled"]) });
  assert.deepEqual(keydown(driver, "Space", activation, { repeat: true }), { status: "ignored", reason: "activation-repeat", focusedId: "enabled" });
  driver.observe({ type: "keyup", key: "Space" });
  assert.equal(keydown(driver, "Space", activation).status, "activated");
});

test("IME confirmation is ignored until composition ends and a fresh activation press arrives", () => {
  const driver = setup();
  driver.observe({ type: "focus-change", contextId: "form", focusedId: "submit", controls: controls(["submit"]) });
  driver.observe({ type: "composition", active: true });
  assert.deepEqual(keydown(driver, "Enter", activation), { status: "ignored", reason: "composing", focusedId: "submit" });
  driver.observe({ type: "composition", active: false });
  assert.deepEqual(keydown(driver, "Enter", activation, { repeat: true }), { status: "ignored", reason: "unheld-repeat", focusedId: "submit" });
  assert.equal(keydown(driver, "Enter", activation).status, "activated");
});

test("key release permits a new activation and trace storage remains bounded", () => {
  const driver = setup({ traceLimit: 3 });
  driver.observe({ type: "focus-change", contextId: "form", focusedId: "save", controls: controls(["save"]) });
  assert.equal(keydown(driver, "Enter", activation).status, "activated");
  driver.observe({ type: "keyup", key: "Enter" });
  assert.equal(keydown(driver, "Enter", activation).status, "activated");
  driver.observe({ type: "keyup", key: "Enter" });

  assert.equal(driver.getTrace().length, 3);
  assert.equal(driver.getTraceLimit(), 3);
});
