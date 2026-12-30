import assert from "node:assert/strict";
import test from "node:test";

import { createShortcutRouter } from "./shortcut-routing.mjs";

function element(tagName, options = {}) {
  return {
    tagName: tagName.toUpperCase(),
    isContentEditable: options.isContentEditable ?? false,
    getAttribute(name) {
      return name === "contenteditable" ? options.contenteditable ?? null : null;
    },
    parentElement: options.parentElement ?? null,
  };
}

function keyEvent(overrides = {}) {
  return {
    key: "z",
    ctrlKey: true,
    altKey: false,
    shiftKey: false,
    metaKey: false,
    repeat: false,
    isComposing: false,
    keyCode: 90,
    defaultPrevented: false,
    target: element("div"),
    prevented: false,
    preventDefault() {
      this.prevented = true;
      this.defaultPrevented = true;
    },
    ...overrides,
  };
}

function setup({ bindings, focus = true, actions = [{ id: "undo", enabled: true }] } = {}) {
  const calls = [];
  const router = createShortcutRouter({
    bindings: bindings ?? [{ key: "z", ctrlKey: true, actionId: "undo" }],
    getFocusContext: () => ({ editorOwnsFocus: focus, modalOwnsFocus: false }),
    getAvailableActions: () => actions,
    dispatch: (action, event) => calls.push({ action, event }),
  });
  return { router, calls };
}

test("dispatches and cancels only one enabled matching editor shortcut", () => {
  const { router, calls } = setup();
  const event = keyEvent();

  assert.equal(router.handleKeyDown(event), true);
  assert.equal(event.defaultPrevented, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].action.id, "undo");
  assert.equal(calls[0].event, event);
});

test("ignores nested editable fields and descendants of contenteditable regions", () => {
  const { router, calls } = setup();
  const textArea = element("textarea");
  const editable = element("div", { isContentEditable: true });
  const nested = element("span", { parentElement: editable });

  for (const target of [element("input"), textArea, nested]) {
    const event = keyEvent({ target });
    assert.equal(router.handleKeyDown(event), false);
    assert.equal(event.defaultPrevented, false);
  }
  assert.equal(calls.length, 0);
});

test("leaves composition, previously cancelled, and modal-owned events alone", () => {
  const { router, calls } = setup();
  const composing = keyEvent({ isComposing: true });
  const alreadyCancelled = keyEvent({ defaultPrevented: true });
  const modalRouter = createShortcutRouter({
    bindings: [{ key: "z", ctrlKey: true, actionId: "undo" }],
    getFocusContext: () => ({ editorOwnsFocus: true, modalOwnsFocus: true }),
    getAvailableActions: () => [{ id: "undo", enabled: true }],
    dispatch: () => calls.push("modal"),
  });
  const modal = keyEvent();

  assert.equal(router.handleKeyDown(composing), false);
  assert.equal(router.handleKeyDown(alreadyCancelled), false);
  assert.equal(modalRouter.handleKeyDown(modal), false);
  assert.equal(calls.length, 0);
  assert.equal(composing.defaultPrevented, false);
  assert.equal(modal.defaultPrevented, false);
});

test("does not route when focus has moved out of the editor", () => {
  const { router, calls } = setup({ focus: false });
  const event = keyEvent();

  assert.equal(router.handleKeyDown(event), false);
  assert.equal(event.defaultPrevented, false);
  assert.equal(calls.length, 0);
});

test("requires exact modifiers and leaves extra-modifier variants uncancelled", () => {
  const { router, calls } = setup();
  const event = keyEvent({ shiftKey: true });

  assert.equal(router.handleKeyDown(event), false);
  assert.equal(event.defaultPrevented, false);
  assert.equal(calls.length, 0);
});

test("permits repeated dispatch only when the matched binding opts in", () => {
  const bindings = [
    { key: "z", ctrlKey: true, actionId: "undo", allowRepeat: true },
  ];
  const { router, calls } = setup({ bindings });
  const event = keyEvent({ repeat: true });

  assert.equal(router.handleKeyDown(event), true);
  assert.equal(calls.length, 1);
});

test("does not dispatch repeat events unless binding metadata permits them", () => {
  const { router, calls } = setup();
  const event = keyEvent({ repeat: true });

  assert.equal(router.handleKeyDown(event), false);
  assert.equal(event.defaultPrevented, false);
  assert.equal(calls.length, 0);
});

test("keeps ambiguous bindings and unavailable write actions unhandled", () => {
  const duplicate = [
    { key: "z", ctrlKey: true, actionId: "undo" },
    { key: "z", ctrlKey: true, actionId: "redo" },
  ];
  const { router, calls } = setup({ bindings: duplicate });
  const ambiguous = keyEvent();
  const { router: deniedRouter, calls: deniedCalls } = setup({
    actions: [{ id: "undo", enabled: false }],
  });
  const denied = keyEvent();

  assert.equal(router.handleKeyDown(ambiguous), false);
  assert.equal(ambiguous.defaultPrevented, false);
  assert.equal(deniedRouter.handleKeyDown(denied), false);
  assert.equal(denied.defaultPrevented, false);
  assert.equal(calls.length, 0);
  assert.equal(deniedCalls.length, 0);
});

test("supports caller supplied viewer navigation actions", () => {
  const { router, calls } = setup({
    bindings: [{ key: "ArrowRight", actionId: "next-board" }],
    actions: [{ id: "next-board", enabled: true, kind: "navigation" }],
  });
  const event = keyEvent({ key: "ArrowRight", ctrlKey: false });

  assert.equal(router.handleKeyDown(event), true);
  assert.equal(calls[0].action.kind, "navigation");
});

test("leaves unmatched keys uncancelled", () => {
  const { router, calls } = setup();
  const event = keyEvent({ key: "x" });

  assert.equal(router.handleKeyDown(event), false);
  assert.equal(event.defaultPrevented, false);
  assert.equal(calls.length, 0);
});
