import assert from "node:assert/strict";
import test from "node:test";
import { mountSemanticObjectMove } from "./semantic-object-move.mjs";

class FakeElement {
  constructor(tagName, document) {
    this.tagName = tagName.toUpperCase();
    this.document = document;
    this.attributes = new Map();
    this.listeners = new Map();
    this.children = [];
    this.value = "";
    this.textContent = "";
    this.disabled = false;
  }
  setAttribute(name, value) { this.attributes.set(name, String(value)); }
  getAttribute(name) { return this.attributes.get(name) ?? null; }
  addEventListener(name, callback) {
    const callbacks = this.listeners.get(name) ?? new Set();
    callbacks.add(callback);
    this.listeners.set(name, callbacks);
  }
  removeEventListener(name, callback) { this.listeners.get(name)?.delete(callback); }
  append(...children) {
    for (const child of children) {
      child.parent = this;
      this.children.push(child);
    }
  }
  remove() {
    if (this.parent) this.parent.children = this.parent.children.filter((child) => child !== this);
  }
  focus() { this.document.activeElement = this; }
  dispatch(name) {
    if (name === "click" && this.disabled) return;
    for (const callback of this.listeners.get(name) ?? []) callback({ type: name, target: this });
  }
  click() { this.dispatch("click"); }
}

class FakeDocument {
  constructor() { this.activeElement = null; }
  createElement(tagName) { return new FakeElement(tagName, this); }
}

function setup({ object = { id: "a", name: "First note", x: 0, y: 0 }, limits, readOnly = false } = {}) {
  const document = new FakeDocument();
  const container = document.createElement("main");
  const moves = [];
  const ui = mountSemanticObjectMove({
    document, container, object, limits, readOnly,
    onMove: (next, previous) => moves.push({ next: { ...next }, previous }),
  });
  const byId = (id) => find(container, (element) => element.id === id);
  const button = (name) => find(container, (element) => element.textContent === name);
  return { document, container, object, ui, moves, byId, button };
}

function find(element, predicate) {
  if (predicate(element)) return element;
  for (const child of element.children) {
    const result = find(child, predicate);
    if (result) return result;
  }
  return undefined;
}

test("native labeled number fields include zero and apply a local preview explicitly", () => {
  const f = setup();
  const x = f.byId("semantic-move-x");
  const y = f.byId("semantic-move-y");
  assert.equal(x.type, "number");
  assert.equal(x.min, "0");
  assert.equal(x.max, "1000");
  assert.equal(find(f.container, (e) => e.htmlFor === x.id)?.textContent, "Horizontal position");
  assert.match(f.byId("semantic-move-preview").textContent, /Local preview: First note at \(0, 0\)/);

  x.value = "12";
  x.dispatch("input");
  y.value = "0";
  y.dispatch("input");
  assert.equal(f.object.x, 0);
  assert.equal(f.moves.length, 0);
  f.button("Move object").click();
  assert.equal(f.object.x, 12);
  assert.equal(f.object.y, 0);
  assert.equal(f.moves.length, 1);
});

test("step buttons support negative bounds and repeated single activations", () => {
  const f = setup({ object: { id: "a", x: -2, y: 3 }, limits: { min: -5, max: 5, step: 2 } });
  const x = f.byId("semantic-move-x");
  f.button("Increase horizontal position").click();
  f.button("Increase horizontal position").click();
  f.button("Decrease vertical position").click();
  assert.equal(x.value, "2");
  assert.equal(f.byId("semantic-move-y").value, "1");
  assert.equal(f.object.x, -2);
  f.button("Move object").click();
  assert.deepEqual([f.object.x, f.object.y], [2, 1]);
});

test("incomplete native number entry survives rendering on either axis", () => {
  for (const axis of ["x", "y"]) {
    const f = setup({ limits: { min: -5, max: 5 } });
    const input = f.byId(`semantic-move-${axis}`);
    let exposed = input.value;
    let pending = "";
    Object.defineProperty(input, "value", {
      get: () => exposed,
      set: (value) => { exposed = value; pending = ""; },
    });
    // Model a native number input: a lone sign is displayed but exposes "".
    const type = (character) => {
      pending += character;
      exposed = pending === "-" ? "" : pending;
      input.dispatch("input");
    };
    type("-");
    assert.match(f.byId("semantic-move-preview").textContent, /invalid/);
    type("5");
    assert.equal(input.value, "-5");
    assert.match(f.byId("semantic-move-preview").textContent,
      axis === "x" ? /at \(-5, 0\)/ : /at \(0, -5\)/);
    f.button("Move object").click();
    assert.equal(f.object[axis], -5);
  }
});

test("partial invalid input is field-specific, focuses the first invalid field, and never moves accepted state", () => {
  const f = setup({ object: { id: "a", x: 8, y: 9 } });
  const x = f.byId("semantic-move-x");
  const y = f.byId("semantic-move-y");
  x.value = "-";
  x.dispatch("input");
  y.value = "1001";
  y.dispatch("input");
  assert.match(f.byId("semantic-move-x-error").textContent, /whole number from 0 to 1000/);
  assert.match(f.byId("semantic-move-y-error").textContent, /whole number from 0 to 1000/);
  f.button("Move object").click();
  assert.equal(f.document.activeElement, x);
  assert.deepEqual([f.object.x, f.object.y], [8, 9]);
  assert.equal(f.moves.length, 0);

  x.value = "0";
  x.dispatch("input");
  assert.equal(f.byId("semantic-move-x-error").textContent, "");
});

test("cancel restores the selected accepted position without applying the preview", () => {
  const f = setup({ object: { id: "a", x: 10, y: 20 } });
  const x = f.byId("semantic-move-x");
  x.value = "40";
  x.dispatch("input");
  f.button("Cancel").click();
  assert.equal(x.value, "10");
  assert.deepEqual([f.object.x, f.object.y], [10, 20]);
  assert.equal(f.moves.length, 0);
});

test("selection change replaces the draft and binds the next move to the new object", () => {
  const f = setup({ object: { id: "a", x: 10, y: 20 } });
  const second = { id: "b", name: "Second note", x: 11, y: 4 };
  f.byId("semantic-move-x").value = "80";
  f.byId("semantic-move-x").dispatch("input");
  f.ui.select(second);
  assert.equal(f.byId("semantic-move-x").value, "11");
  assert.match(f.byId("semantic-move-preview").textContent, /Second note at \(11, 4\)/);
  f.byId("semantic-move-y").value = "7";
  f.byId("semantic-move-y").dispatch("input");
  f.button("Move object").click();
  assert.deepEqual([f.object.x, f.object.y], [10, 20]);
  assert.deepEqual([second.x, second.y], [11, 7]);
});

test("read-only transitions disable entry and steps while preserving the draft", () => {
  const f = setup({ object: { id: "a", x: 1, y: 2 } });
  const x = f.byId("semantic-move-x");
  x.value = "5";
  x.dispatch("input");
  f.ui.setReadOnly(true);
  assert.equal(x.readOnly, true);
  assert.equal(f.button("Increase horizontal position").disabled, true);
  x.value = "99";
  x.dispatch("input");
  f.button("Move object").click();
  assert.equal(f.object.x, 1);
  f.ui.setReadOnly(false);
  assert.equal(x.readOnly, false);
  assert.equal(x.value, "5");
  f.button("Move object").click();
  assert.equal(f.object.x, 5);
});
