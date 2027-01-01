import assert from "node:assert/strict";
import test from "node:test";
import { createAccessibleRangeControl } from "./accessible-range-control.mjs";

class Element {
  constructor(tagName, document) {
    this.tagName = tagName.toUpperCase();
    this.ownerDocument = document;
    this.children = [];
    this.attributes = new Map();
    this.listeners = new Map();
    this.textContent = "";
    this.value = "";
    this.disabled = false;
    this.parentElement = null;
  }
  append(...nodes) {
    for (const node of nodes) { node.parentElement = this; this.children.push(node); }
  }
  setAttribute(name, value) { this.attributes.set(name, String(value)); }
  getAttribute(name) { return this.attributes.get(name) ?? null; }
  addEventListener(type, listener) {
    const listeners = this.listeners.get(type) ?? [];
    listeners.push(listener);
    this.listeners.set(type, listeners);
  }
  dispatch(type, event = {}) {
    event.target ??= this;
    event.currentTarget = this;
    for (const listener of this.listeners.get(type) ?? []) listener(event);
  }
  click() { if (!this.disabled) this.dispatch("click"); }
}
class Document {
  createElement(tagName) { return new Element(tagName, this); }
}

function setup({ selection = { key: "shape-a", value: 0.2 }, canWrite = true, onConfirm = () => {}, scale = { min: 0, max: 1, step: 0.1 } } = {}) {
  const document = new Document();
  const control = createAccessibleRangeControl({ document, label: "Opacity", scale, selection, canWrite, onConfirm });
  return { ...control, document };
}
function all(root) { return [root, ...root.children.flatMap(all)]; }
function input(root) { return all(root).find((node) => node.tagName === "INPUT"); }
function button(root, name) { return all(root).find((node) => node.tagName === "BUTTON" && node.textContent.startsWith(name)); }
function text(root) { return all(root).map((node) => node.textContent).join(" "); }
function setValue(field, value) {
  field.value = value;
  field.dispatch("input");
}

test("fractional steps remain exact across repeated increments and both endpoints", () => {
  const { element, preview } = setup({ selection: { key: "shape-a", value: 0.1 }, scale: { min: 0, max: 0.3, step: 0.1 } });
  const field = input(element);
  assert.equal(field.getAttribute("aria-label"), "Opacity");
  button(element, "Increase").click();
  button(element, "Increase").click();
  assert.equal(field.value, "0.3");
  assert.match(text(element), /Allowed values: 0\.0 to 0\.3 in steps of 0\.1/);
  button(element, "Increase").click();
  assert.equal(field.value, "0.3");
  button(element, "Decrease").click();
  button(element, "Decrease").click();
  button(element, "Decrease").click();
  assert.equal(field.value, "0.0");
  assert.equal(preview(), true);
});

test("empty and off-step entry never silently rounds and gives allowable values", () => {
  const { element, preview } = setup({ selection: { key: "shape-a", value: 0.25 }, scale: { min: 0, max: 1, step: 0.25 } });
  const field = input(element);
  setValue(field, "");
  assert.equal(preview(), false);
  assert.match(text(element), /Enter a value/);
  setValue(field, "0.3");
  assert.equal(preview(), false);
  assert.equal(field.value, "0.3");
  assert.match(text(element), /0\.25 increments from 0\.00/);
  setValue(field, "0.251");
  assert.equal(preview(), false);
  assert.equal(field.value, "0.251");
});

test("mixed selection starts empty and requires an explicit valid preview", () => {
  const { element, preview } = setup({ selection: { key: "shape-a", value: null } });
  assert.equal(input(element).value, "");
  assert.equal(preview(), false);
  setValue(input(element), "0.4");
  assert.equal(preview(), true);
  assert.match(text(element), /Preview/);
});

test("canceling a preview does not call confirmation", () => {
  const calls = [];
  const control = setup({ onConfirm: (request) => calls.push(request) });
  setValue(input(control.element), "0.5");
  assert.equal(control.preview(), true);
  control.cancel();
  assert.equal(input(control.element).value, "0.2");
  control.confirm();
  assert.deepEqual(calls, []);
});

test("write loss or selection change before confirmation refuses without side effects", () => {
  for (const change of [
    (control) => control.setContext({ selection: { key: "shape-a", value: 0.2 }, canWrite: false }),
    (control) => control.setContext({ selection: { key: "shape-b", value: 0.2 }, canWrite: true }),
  ]) {
    const calls = [];
    const control = setup({ onConfirm: (request) => calls.push(request) });
    setValue(input(control.element), "0.5");
    assert.equal(control.preview(), true);
    change(control);
    control.confirm();
    assert.deepEqual(calls, []);
  }
});

test("confirmation reports the explicit preview value and original selection", () => {
  const calls = [];
  const control = setup({ onConfirm: (request) => calls.push(request) });
  setValue(input(control.element), "0.5");
  assert.equal(control.preview(), true);
  control.confirm();
  assert.deepEqual(calls, [{ selectionKey: "shape-a", value: 0.5 }]);
});
