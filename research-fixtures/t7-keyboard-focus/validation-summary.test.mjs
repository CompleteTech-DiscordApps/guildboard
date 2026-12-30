import assert from "node:assert/strict";
import test from "node:test";
import { createValidationSummary } from "./validation-summary.mjs";

class NodeDouble {
  constructor(tagName = "div", textContent = "") {
    this.tagName = tagName.toUpperCase();
    this.textContent = textContent;
    this.children = [];
    this.attributes = new Map();
    this.listeners = new Map();
    this.hidden = false;
    this.isConnected = true;
    this.href = "";
    this.id = "";
  }

  append(...nodes) { this.children.push(...nodes); }
  replaceChildren(...nodes) { this.children = [...nodes]; }
  addEventListener(type, listener) {
    const listeners = this.listeners.get(type) ?? [];
    listeners.push(listener);
    this.listeners.set(type, listeners);
  }
  dispatch(type, event = {}) {
    for (const listener of this.listeners.get(type) ?? []) listener(event);
    return event;
  }
  setAttribute(name, value) { this.attributes.set(name, String(value)); }
  getAttribute(name) { return this.attributes.get(name) ?? null; }
  removeAttribute(name) { this.attributes.delete(name); }
  focus() { this.focusCalls = (this.focusCalls ?? 0) + 1; }
}

function field(label, { valid = false, message = "Required", id = "", describedBy = "hint" } = {}) {
  const control = new NodeDouble("input");
  control.id = id;
  control.type = "text";
  control.validity = { valid };
  control.validationMessage = message;
  control.labels = [new NodeDouble("label", label)];
  control.form = null;
  if (describedBy) control.setAttribute("aria-describedby", describedBy);
  return control;
}

function formWith(...controls) {
  const form = new NodeDouble("form");
  form.elements = controls;
  for (const control of controls) control.form = form;
  return form;
}

function summary() {
  const node = new NodeDouble("div");
  node.ownerDocument = { createElement: (tagName) => new NodeDouble(tagName) };
  return node;
}
function link(summaryNode, index = 0) { return summaryNode.children[index].children[0]; }

test("renders all invalid fields in current form order with visible labels and unique return targets", () => {
  const first = field("Name");
  const second = field("Name");
  const formA = formWith(first, second);
  const summaryA = summary();
  const validationA = createValidationSummary({ form: formA, summary: summaryA });
  assert.equal(validationA.update(), 2);

  const other = field("Name");
  const formB = formWith(other);
  const summaryB = summary();
  createValidationSummary({ form: formB, summary: summaryB }).update();

  const firstTarget = decodeURIComponent(link(summaryA, 0).href.slice(1));
  const secondTarget = decodeURIComponent(link(summaryA, 1).href.slice(1));
  const otherTarget = decodeURIComponent(link(summaryB).href.slice(1));
  assert.notEqual(firstTarget, secondTarget);
  assert.notEqual(firstTarget, otherTarget);
  assert.notEqual(secondTarget, otherTarget);
  assert.equal(link(summaryA, 0).textContent, "Name: Required");
  assert.equal(link(summaryA, 1).textContent, "Name: Required");
});

test("disambiguates preexisting duplicate control IDs across forms", () => {
  const first = field("First form", { id: "shared-control" });
  const second = field("Second form", { id: "shared-control" });
  const firstSummary = summary();
  const secondSummary = summary();
  createValidationSummary({ form: formWith(first), summary: firstSummary }).update();
  createValidationSummary({ form: formWith(second), summary: secondSummary }).update();
  assert.notEqual(first.id, second.id);
  assert.equal(decodeURIComponent(link(firstSummary).href.slice(1)), first.id);
  assert.equal(decodeURIComponent(link(secondSummary).href.slice(1)), second.id);
});

test("retains field descriptions while associating field-specific summary errors", () => {
  const control = field("Title", { describedBy: "hint existing-error" });
  const summaryNode = summary();
  createValidationSummary({ form: formWith(control), summary: summaryNode }).update();
  const [summaryErrorId] = control.getAttribute("aria-describedby").split(" ").slice(-1);
  assert.equal(control.getAttribute("aria-invalid"), "true");
  assert.ok(control.getAttribute("aria-describedby").includes("hint"));
  assert.ok(control.getAttribute("aria-describedby").includes("existing-error"));
  assert.equal(summaryNode.children[0].children[0].id, summaryErrorId);
});

test("submission focuses the first error and entry activation focuses its associated field", () => {
  const first = field("First");
  const second = field("Second");
  const summaryNode = summary();
  const validation = createValidationSummary({ form: formWith(first, second), summary: summaryNode });
  assert.equal(validation.submit(), false);
  assert.equal(first.focusCalls, 1);
  assert.equal(second.focusCalls, undefined);
  let prevented = false;
  link(summaryNode, 1).dispatch("click", { preventDefault() { prevented = true; } });
  assert.equal(prevented, true);
  assert.equal(second.focusCalls, 1);
});

test("background correction refreshes the summary without stealing focus", () => {
  const first = field("First");
  const middle = field("Middle");
  const last = field("Last");
  const summaryNode = summary();
  const validation = createValidationSummary({ form: formWith(first, middle, last), summary: summaryNode });
  validation.submit();
  first.focusCalls = 0;
  middle.validity.valid = true;
  validation.update();
  assert.equal(summaryNode.children.length, 2);
  assert.equal(first.focusCalls, 0);
  assert.equal(last.focusCalls, undefined);
  assert.equal(middle.getAttribute("aria-invalid"), null);
  assert.equal(middle.getAttribute("aria-describedby"), "hint");
});

test("omits controls that are hidden, removed, disabled, or no longer belong to the form", () => {
  const visible = field("Visible");
  const hidden = field("Hidden");
  hidden.hidden = true;
  const removed = field("Removed");
  removed.isConnected = false;
  const disabled = field("Disabled");
  disabled.disabled = true;
  const moved = field("Moved");
  const summaryNode = summary();
  const form = formWith(visible, hidden, removed, disabled, moved);
  moved.form = new NodeDouble("form");
  createValidationSummary({ form, summary: summaryNode }).update();
  assert.equal(summaryNode.children.length, 1);
  assert.match(link(summaryNode).textContent, /^Visible:/);
});

test("removing an invalid control clears its associations and summary entry", () => {
  const removed = field("Removed later");
  const remaining = field("Remaining");
  const form = formWith(removed, remaining);
  const summaryNode = summary();
  const validation = createValidationSummary({ form, summary: summaryNode });
  validation.update();
  removed.isConnected = false;
  form.elements = [remaining];
  validation.update();
  assert.equal(removed.getAttribute("aria-invalid"), null);
  assert.equal(removed.getAttribute("aria-describedby"), "hint");
  assert.equal(summaryNode.children.length, 1);
  assert.match(link(summaryNode).textContent, /^Remaining:/);
});

test("withdrawal clears errors and associations and prevents stale activation", () => {
  const control = field("Private label", { message: "Private diagnostic" });
  const summaryNode = summary();
  const validation = createValidationSummary({ form: formWith(control), summary: summaryNode });
  validation.update();
  const oldLink = link(summaryNode);
  validation.setAccess(false);
  assert.equal(summaryNode.children.length, 0);
  assert.equal(control.getAttribute("aria-invalid"), null);
  assert.equal(control.getAttribute("aria-describedby"), "hint");
  oldLink.dispatch("click", { preventDefault() {} });
  assert.equal(control.focusCalls, undefined);
  assert.equal(validation.update(), 0);
});

test("submit and summary links are keyboard-operable native anchors", () => {
  const control = field("Keyboard field");
  const summaryNode = summary();
  const validation = createValidationSummary({ form: formWith(control), summary: summaryNode });
  validation.submit();
  const entryLink = link(summaryNode);
  assert.equal(entryLink.tagName, "A");
  assert.match(entryLink.href, /^#/);
  entryLink.dispatch("click", { preventDefault() {} });
  assert.equal(control.focusCalls, 2);
});
