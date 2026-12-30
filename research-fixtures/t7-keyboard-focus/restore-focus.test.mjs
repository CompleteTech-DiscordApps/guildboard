import assert from "node:assert/strict";
import test from "node:test";
import { restoreFocus } from "./restore-focus.mjs";

class ElementDouble {
  constructor(tagName, { id = tagName, disabled = false, hidden = false, inert = false, focusSucceeds = true } = {}) {
    this.tagName = tagName.toUpperCase();
    this.id = id;
    this.disabled = disabled;
    this.hidden = hidden;
    this.inert = inert;
    this.focusSucceeds = focusSucceeds;
    this.isConnected = true;
    this.parentElement = null;
    this.attributes = new Map();
    this.children = [];
    this.focusCalls = 0;
  }

  append(child) {
    child.parentElement = this;
    this.children.push(child);
    return child;
  }

  contains(candidate) {
    for (let node = candidate; node; node = node.parentElement) {
      if (node === this) return true;
    }
    return false;
  }

  matches(selector) {
    return selector.split(", ").some((part) => {
      if (/^h[1-6]$/.test(part)) return this.tagName.toLowerCase() === part;
      if (part === "a[href]") return this.tagName === "A" && this.attributes.has("href");
      if (part === "[tabindex]") return this.attributes.has("tabindex");
      return this.tagName.toLowerCase() === part;
    });
  }

  hasAttribute(name) {
    return this.attributes.has(name);
  }

  getAttribute(name) {
    return this.attributes.get(name) ?? null;
  }

  focus() {
    this.focusCalls += 1;
    if (this.focusSucceeds) this.ownerDocument.activeElement = this;
  }
}

function makeView() {
  const document = { activeElement: null };
  const view = new ElementDouble("main", { id: "authorized-view" });
  view.ownerDocument = document;
  view.contains = (candidate) => ElementDouble.prototype.contains.call(view, candidate);
  const add = (parent, tag, options) => {
    const element = parent.append(new ElementDouble(tag, options));
    element.ownerDocument = document;
    return element;
  };
  return { document, view, add };
}

test("uses the surviving trigger before ordered same-view fallbacks", () => {
  const { document, view, add } = makeView();
  const trigger = add(view, "button", { id: "dialog-trigger" });
  const heading = add(view, "h2", { id: "view-heading" });
  const control = add(view, "input", { id: "view-control" });

  const result = restoreFocus({ document, trigger, fallbackTargets: [heading, control], view });

  assert.deepEqual(result, { ok: true, target: trigger });
  assert.equal(document.activeElement, trigger);
  assert.equal(trigger.focusCalls, 1);
  assert.equal(heading.focusCalls, 0);
});

test("skips a removed trigger and restores to the first eligible fallback", () => {
  const { document, view, add } = makeView();
  const trigger = add(view, "button", { id: "removed-trigger" });
  trigger.isConnected = false;
  const heading = add(view, "h2", { id: "fallback-heading" });
  const later = add(view, "button", { id: "later-fallback" });

  const result = restoreFocus({ document, trigger, fallbackTargets: [heading, later], view });

  assert.deepEqual(result, { ok: true, target: heading });
  assert.equal(document.activeElement, heading);
  assert.equal(later.focusCalls, 0);
});

test("skips disabled controls and targets inside hidden sections", () => {
  const { document, view, add } = makeView();
  const disabled = add(view, "button", { id: "disabled", disabled: true });
  const hiddenSection = add(view, "section", { id: "hidden-section", hidden: true });
  const hiddenControl = add(hiddenSection, "button", { id: "hidden-control" });
  const eligible = add(view, "button", { id: "eligible" });

  const result = restoreFocus({ document, fallbackTargets: [disabled, hiddenControl, eligible], view });

  assert.deepEqual(result, { ok: true, target: eligible });
  assert.equal(disabled.focusCalls, 0);
  assert.equal(hiddenControl.focusCalls, 0);
});

test("skips controls beneath an inert ancestor", () => {
  const { document, view, add } = makeView();
  const inertSection = add(view, "section", { id: "inert-section", inert: true });
  const blocked = add(inertSection, "button", { id: "inert-child" });
  const eligible = add(view, "h2", { id: "eligible-heading" });

  const result = restoreFocus({ document, fallbackTargets: [blocked, eligible], view });

  assert.deepEqual(result, { ok: true, target: eligible });
  assert.equal(blocked.focusCalls, 0);
});

test("does not focus a control moved to a different board", () => {
  const { document, view, add } = makeView();
  const trigger = add(view, "button", { id: "trigger" });
  const moved = add(view, "button", { id: "moved-control" });
  const otherBoard = new ElementDouble("main", { id: "other-board" });
  otherBoard.ownerDocument = document;
  otherBoard.append(moved);
  const local = add(view, "h2", { id: "local-heading" });

  const result = restoreFocus({ document, trigger: null, fallbackTargets: [moved, local], view });

  assert.deepEqual(result, { ok: true, target: local });
  assert.equal(moved.focusCalls, 0);
  assert.notEqual(document.activeElement, trigger);
});

test("tries the next candidate when focus() does not move actual focus", () => {
  const { document, view, add } = makeView();
  const ineffective = add(view, "button", { id: "ineffective", focusSucceeds: false });
  const working = add(view, "input", { id: "working" });

  const result = restoreFocus({ document, fallbackTargets: [ineffective, working], view });

  assert.deepEqual(result, { ok: true, target: working });
  assert.equal(ineffective.focusCalls, 1);
  assert.equal(document.activeElement, working);
});

test("returns an explicit failure when the authorized view disappeared", () => {
  const { document, view, add } = makeView();
  const fallback = add(view, "h2", { id: "fallback" });
  view.isConnected = false;

  assert.deepEqual(restoreFocus({ document, fallbackTargets: [fallback], view }), {
    ok: false,
    reason: "view-unavailable",
  });
  assert.equal(fallback.focusCalls, 0);
});

test("normal Escape dismissal restores focus to its usable trigger", () => {
  const { document, view, add } = makeView();
  const dialog = add(view, "dialog", { id: "dialog" });
  const trigger = add(view, "button", { id: "trigger" });
  dialog.open = true;
  let restoreResult;
  const dismiss = (key) => {
    if (key !== "Escape") return;
    dialog.open = false;
    restoreResult = restoreFocus({ document, trigger, fallbackTargets: [], view });
  };

  dismiss("Escape");

  assert.equal(dialog.open, false);
  assert.deepEqual(restoreResult, { ok: true, target: trigger });
  assert.equal(document.activeElement, trigger);
});
