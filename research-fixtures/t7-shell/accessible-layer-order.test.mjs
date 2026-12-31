import assert from "node:assert/strict";
import { test } from "node:test";
import { createLayerOrderControl } from "./accessible-layer-order.mjs";

class LocalElement {
  constructor(tagName, ownerDocument) {
    this.tagName = tagName.toUpperCase();
    this.ownerDocument = ownerDocument;
    this.children = [];
    this.attributes = new Map();
    this.listeners = new Map();
    this.parentNode = null;
    this._disabled = false;
    this.textContent = "";
  }
  get disabled() { return this._disabled; }
  set disabled(value) {
    this._disabled = value;
    if (value && this.ownerDocument.activeElement === this) this.ownerDocument.activeElement = null;
  }
  contains(node) { return this === node || this.children.some((child) => child.contains(node)); }
  insertBefore(node, reference) {
    if (node.parentNode) node.parentNode.removeChild(node);
    const index = reference === null ? this.children.length : this.children.indexOf(reference);
    if (index < 0) throw new Error("reference is not a child");
    this.children.splice(index, 0, node);
    node.parentNode = this;
    return node;
  }
  setAttribute(name, value) { this.attributes.set(name, String(value)); }
  getAttribute(name) { return this.attributes.get(name) ?? null; }
  append(...nodes) {
    for (const node of nodes) {
      if (node.parentNode) node.parentNode.removeChild(node);
      this.children.push(node);
      node.parentNode = this;
    }
  }
  removeChild(node) {
    const index = this.children.indexOf(node);
    if (node.contains(this.ownerDocument.activeElement)) this.ownerDocument.activeElement = null;
    if (index !== -1) this.children.splice(index, 1);
    node.parentNode = null;
    return node;
  }
  addEventListener(name, callback) {
    const listeners = this.listeners.get(name) ?? [];
    listeners.push(callback);
    this.listeners.set(name, listeners);
  }
  dispatchEvent(event) {
    event.target ??= this;
    for (const callback of this.listeners.get(event.type) ?? []) callback(event);
    return true;
  }
  click() {
    if (!this.disabled) this.dispatchEvent({ type: "click", target: this });
  }
  focus() { this.ownerDocument.activeElement = this; }
}

class LocalDocument {
  constructor() { this.activeElement = null; }
  createElement(tagName) { return new LocalElement(tagName, this); }
  // The local document double models native button keyboard activation by
  // forwarding Enter and Space to the same click event used by pointer input.
  keyActivate(button, key) {
    if (key === "Enter" || key === " ") button.click();
  }
}

const items = (...pairs) => pairs.map(([id, label]) => ({ id, label }));
const rowList = (control) => control.element.children.find((child) => child.tagName === "OL");
const row = (control, id) => rowList(control).children.find((entry) => entry.layerId === id);
const rows = (control) => rowList(control).children;
const label = (button) => button.getAttribute("aria-label");
const text = (element) => element.textContent;

function makeControl(initial, onRequest = () => {}) {
  const document = new LocalDocument();
  const control = createLayerOrderControl({ document, items: initial, onRequest });
  for (const entry of rows(control)) {
    entry.layerId = entry.children[0].textContent;
  }
  return { control, document };
}

function bindIds(control, idByLabel) {
  for (const entry of rows(control)) entry.layerId = idByLabel[entry.children[0].textContent];
}

function itemRows(control) {
  return rows(control).map((entry) => ({
    label: text(entry.children[0]),
    position: text(entry.children[1]),
    earlier: entry.children[2],
    later: entry.children[3],
  }));
}

const duplicateItems = () => items(["a", "Note"], ["b", "Note"], ["c", "Sketch"]);

test("renders one-based positions, totals, and unambiguous labelled controls", () => {
  const { control } = makeControl(duplicateItems());
  bindIds(control, { Note: "b", Sketch: "c" });
  const rendered = itemRows(control);
  assert.deepEqual(rendered.map(({ position }) => position), ["Position 1 of 3", "Position 2 of 3", "Position 3 of 3"]);
  assert.equal(label(rendered[0].earlier), "Move “Note” (position 1) earlier");
  assert.equal(label(rendered[1].later), "Move “Note” (position 2) later");
  assert.equal(rendered[0].earlier.disabled, true);
  assert.equal(rendered[2].later.disabled, true);
  assert.equal(rendered[0].later.disabled, false);
});

test("first, last, and sole item boundaries disable unavailable directions", () => {
  const { control } = makeControl(items(["only", "Solo"]));
  const solo = itemRows(control)[0];
  assert.equal(solo.position, "Position 1 of 1");
  assert.equal(solo.earlier.disabled, true);
  assert.equal(solo.later.disabled, true);

  control.refresh(items(["first", "First"], ["last", "Last"]));
  bindIds(control, { First: "first", Last: "last" });
  const [first, last] = itemRows(control);
  assert.equal(first.earlier.disabled, true);
  assert.equal(first.later.disabled, false);
  assert.equal(last.earlier.disabled, false);
  assert.equal(last.later.disabled, true);
});

test("keyboard and single click activation request the same intent", () => {
  const calls = [];
  const { control, document } = makeControl(items(["a", "Alpha"], ["b", "Beta"]), (request) => calls.push(request));
  bindIds(control, { Alpha: "a", Beta: "b" });
  const clickButton = itemRows(control)[0].later;
  clickButton.click();
  const clickRequest = calls.pop();
  control.refresh(items(["a", "Alpha"], ["b", "Beta"]), { requestId: clickRequest.requestId, accepted: false });
  const keyboardButton = itemRows(control)[0].later;
  document.keyActivate(keyboardButton, "Enter");
  const keyboardRequest = calls.pop();
  assert.equal(keyboardRequest.id, clickRequest.id);
  assert.equal(keyboardRequest.direction, clickRequest.direction);
});

test("a pending request keeps the received order visible until accepted refresh", () => {
  const calls = [];
  const { control } = makeControl(items(["a", "Alpha"], ["b", "Beta"], ["c", "Gamma"]), (request) => calls.push(request));
  bindIds(control, { Alpha: "a", Beta: "b", Gamma: "c" });
  const originalRows = rows(control).map((entry) => text(entry.children[0]));
  itemRows(control)[1].later.click();
  assert.deepEqual(rows(control).map((entry) => text(entry.children[0])), originalRows);
  assert.match(text(control.element.children[3]), /Waiting for confirmation/);
  assert.ok(itemRows(control).every(({ earlier, later }) => earlier.disabled && later.disabled));
  const request = calls[0];
  control.refresh(items(["b", "Beta"], ["a", "Alpha"], ["c", "Gamma"]), { requestId: request.requestId, accepted: true });
  assert.deepEqual(rows(control).map((entry) => text(entry.children[0])), ["Beta", "Alpha", "Gamma"]);
  assert.match(text(control.element.children[3]), /position 1 of 3/);
});

test("an intervening remote reorder preserves row identity and the pending request", () => {
  const calls = [];
  const { control } = makeControl(items(["a", "Alpha"], ["b", "Beta"], ["c", "Gamma"]), (request) => calls.push(request));
  bindIds(control, { Alpha: "a", Beta: "b", Gamma: "c" });
  const beta = row(control, "b");
  beta.children[2].focus();
  beta.children[3].click();
  const request = calls[0];
  control.refresh(items(["c", "Gamma"], ["b", "Beta"], ["a", "Alpha"]));
  bindIds(control, { Alpha: "a", Beta: "b", Gamma: "c" });
  assert.equal(row(control, "b"), beta);
  assert.equal(control.element.ownerDocument.activeElement, control.element);
  assert.deepEqual(rows(control).map((entry) => entry.layerId), ["c", "b", "a"]);
  assert.match(text(control.element.children[3]), /Waiting for confirmation/);
  assert.ok(itemRows(control).every(({ earlier, later }) => earlier.disabled && later.disabled));
  control.refresh(items(["c", "Gamma"], ["a", "Alpha"], ["b", "Beta"]), { requestId: request.requestId, accepted: true });
  assert.deepEqual(rows(control).map((entry) => entry.layerId), ["c", "a", "b"]);
  assert.match(text(control.element.children[3]), /position 3 of 3/);
});

test("denial clears pending state without applying a requested reorder", () => {
  const calls = [];
  const { control } = makeControl(items(["a", "Alpha"], ["b", "Beta"]), (request) => calls.push(request));
  bindIds(control, { Alpha: "a", Beta: "b" });
  itemRows(control)[0].later.click();
  control.refresh(items(["a", "Alpha"], ["b", "Beta"]), { requestId: calls[0].requestId, accepted: false });
  assert.deepEqual(rows(control).map((entry) => text(entry.children[0])), ["Alpha", "Beta"]);
  assert.match(text(control.element.children[3]), /Move denied/);
  assert.equal(itemRows(control)[0].later.disabled, false);
});

test("target disappearance cancels its pending request and reports why", () => {
  const calls = [];
  const { control } = makeControl(items(["a", "Alpha"], ["b", "Beta"]), (request) => calls.push(request));
  bindIds(control, { Alpha: "a", Beta: "b" });
  itemRows(control)[0].later.click();
  control.refresh(items(["b", "Beta"]));
  assert.deepEqual(rows(control).map((entry) => text(entry.children[0])), ["Beta"]);
  assert.match(text(control.element.children[3]), /no longer present/);
  assert.equal(itemRows(control)[0].earlier.disabled, true);
  itemRows(control)[0].later.click();
  assert.equal(calls.length, 1);
});

test("viewer mode disables requests and retains correlation for late outcomes", () => {
  const calls = [];
  const { control } = makeControl(items(["a", "Alpha"], ["b", "Beta"]), (request) => calls.push(request));
  bindIds(control, { Alpha: "a", Beta: "b" });
  control.setMode("viewer");
  assert.match(text(control.element.children[1]), /read only/);
  assert.ok(itemRows(control).every(({ earlier, later }) => earlier.disabled && later.disabled));
  itemRows(control)[0].later.click();
  assert.equal(calls.length, 0);
  control.setMode("editor");
  itemRows(control)[0].later.click();
  assert.equal(calls.length, 1);
  control.setMode("viewer");
  assert.match(text(control.element.children[3]), /Waiting for confirmation/);
  itemRows(control)[0].later.click();
  assert.equal(calls.length, 1);
  control.refresh(items(["b", "Beta"], ["a", "Alpha"]), { requestId: "unrelated", accepted: true });
  assert.match(text(control.element.children[3]), /Waiting for confirmation/);
  control.refresh(items(["b", "Beta"], ["a", "Alpha"]), { requestId: calls[0].requestId, accepted: true });
  assert.match(text(control.element.children[3]), /Move confirmed.*position 2 of 2/);
  assert.ok(itemRows(control).every(({ earlier, later }) => earlier.disabled && later.disabled));
});

function describe(item) {
  return item ? `“${item.label}” (position ${item.index})` : "the layer";
}


test("refresh preserves or redirects focus when rows move, disappear, or become disabled", () => {
  const initial = items(["a", "Alpha"], ["b", "Beta"], ["c", "Gamma"]);
  const { control, document } = makeControl(initial);
  const betaLater = itemRows(control)[1].later;
  betaLater.focus();
  control.refresh(items(["b", "Beta"], ["a", "Alpha"], ["c", "Gamma"]));
  assert.equal(document.activeElement, betaLater);
  control.refresh(initial);
  const betaEarlier = itemRows(control)[1].earlier;
  betaEarlier.focus();
  control.refresh(initial);
  assert.equal(document.activeElement, betaEarlier);
  control.refresh(items(["b", "Beta"], ["a", "Alpha"], ["c", "Gamma"]));
  assert.equal(document.activeElement, itemRows(control)[0].later);
  const alphaEarlier = itemRows(control)[1].earlier;
  alphaEarlier.focus();
  control.refresh(items(["a", "Alpha"], ["c", "Gamma"], ["b", "Beta"]));
  assert.equal(document.activeElement, itemRows(control)[0].later);
  itemRows(control)[2].earlier.focus();
  control.refresh(items(["a", "Alpha"], ["c", "Gamma"]));
  assert.equal(document.activeElement, itemRows(control)[0].later);
  control.setMode("viewer");
  assert.equal(document.activeElement, control.element);
});

test("viewer mode announces a late denial and releases the pending request", () => {
  const calls = [];
  const initial = items(["a", "Alpha"], ["b", "Beta"]);
  const { control } = makeControl(initial, (request) => calls.push(request));
  itemRows(control)[0].later.click();
  control.setMode("viewer");
  control.setMode("editor");
  itemRows(control)[0].later.click();
  assert.equal(calls.length, 1);
  control.setMode("viewer");
  control.refresh(initial, { requestId: calls[0].requestId, accepted: false });
  assert.match(text(control.element.children[3]), /Move denied/);
  control.setMode("editor");
  itemRows(control)[0].later.click();
  assert.equal(calls.length, 2);
});
